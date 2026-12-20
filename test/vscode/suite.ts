// Tests that run inside a real VS Code window (see scripts/test-vscode.mjs).
// VS Code is started three times: "main" (locks, unlocks, timers, terminal,
// commands; ends locked), "restart" (blocked extensions must not load; then
// unlock) and "after" (everything is back). Each step is recorded in a JSON
// file as soon as it finishes, so a crash keeps what ran so far.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { AI_EXTENSIONS, AI_SETTINGS } from "../../src/catalog/aiTools";
import { deepEqual } from "../../src/core/equal";
import { normalizeId } from "../../src/core/ids";
import type { LockState } from "../../src/core/state";
import type { AiLockdownApi } from "../../src/extension";
import type { StoppedTool } from "../../src/lockdown/terminalGuard";
import { DialogStub } from "./dialogStub";
import { Recorder, check, sleep, waitFor, withTimeout } from "./harness";

const EXTENSION_ID = "toarjungarg.ailockdown";
const Global = vscode.ConfigurationTarget.Global;
const Workspace = vscode.ConfigurationTarget.Workspace;

// Waiting times, in milliseconds.
/** A setting switched back by the lock: the extension waits up to ~1.3 s, then writes. */
const ENFORCE_WAIT_MS = 12_000;
/** A new terminal may take a while to start its shell (the shell's own startup files run). */
const SHELL_WAIT_MS = 45_000;
const BLOCK_WAIT_MS = 20_000;
/** A sleeping command must be stopped well before it would end by itself. */
const SLEEP_SECONDS = 20;
const INTERRUPT_LIMIT_MS = 12_000;
/** A timed lock for the timer test (minutes), and how long to wait for it to end. */
const SHORT_LOCK_MINUTES = 0.05;
const TIMED_END_WAIT_MS = 25_000;
/** How close a computed end time must be to the expected one. */
const TIME_TOLERANCE_MS = 10_000;
const MINUTE_MS = 60_000;
/** VS Code saves an extension's stored values a moment after they change; wait before the window closes. */
const STORAGE_FLUSH_MS = 3000;

/** The test profile's starting values (they match the runner's settings). */
const ORIGINAL_ALLOWED = { "*": true, "plainco.formatter": true };
const ORIGINAL_EXTRA = ["plainco.extra-tool"];
const ORIGINAL_ALLOWED_EXTENSIONS = ["fakeai.allowed-bot"];
const FAKE_IDS = ["fakeai.ghostwriter", "fakeai.helper-chat", "fakeai.allowed-bot", "plainco.formatter", "plainco.extra-tool"];
/** The fakes the lock must stop from loading (the other two keep running). */
const BLOCKED_FAKES = ["fakeai.ghostwriter", "fakeai.helper-chat", "plainco.extra-tool"];
const KEPT_FAKES = ["fakeai.allowed-bot", "plainco.formatter"];

/** The four settings the lock is expected to change in every VS Code version. */
const CORE_KEYS = ["chat.disableAIFeatures", "chat.agent.enabled", "chat.copilotCliCommand.enabled", "editor.inlineSuggest.enabled"];
/** Every aiLockdown setting any step may change (all must be back to unset at the end). */
const OWN_KEYS = [
  "blockBuiltInAI",
  "blockInlineSuggestions",
  "blockExtensions",
  "detectAIExtensions",
  "blockTerminalTools",
  "restartExtensions",
  "allowEarlyUnlock",
  "confirmUnlock",
  "lockWhenOpened",
];

let api!: AiLockdownApi;
const stub = new DialogStub();

// --- Small helpers ------------------------------------------------------------

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration();
const globalValue = (key: string): unknown => config().inspect(key)?.globalValue;
const workspaceValue = (key: string): unknown => config().inspect(key)?.workspaceValue;
const isKnown = (key: string): boolean => config().inspect(key)?.defaultValue !== undefined;
const setUser = (key: string, value: unknown): Thenable<void> => config().update(key, value, Global);
const setWorkspace = (key: string, value: unknown): Thenable<void> => config().update(key, value, Workspace);

function readStateFile(): LockState {
  return JSON.parse(fs.readFileSync(api.store.file, "utf8")) as LockState;
}

type Snapshot = Record<string, { global: unknown; workspace: unknown }>;

/** Every setting a lock may touch, at user and workspace level. */
function snapshot(): Snapshot {
  const result: Snapshot = {};
  for (const key of [...AI_SETTINGS.map((item) => item.key), "extensions.allowed"]) {
    result[key] = { global: globalValue(key), workspace: workspaceValue(key) };
  }
  return result;
}

/** What the profile holds before any lock (from the runner's settings files). */
function expectedSnapshot(): Snapshot {
  const result = snapshot();
  for (const key of Object.keys(result)) {
    result[key] = { global: undefined, workspace: undefined };
  }
  result["chat.agent.enabled"].global = true;
  result["extensions.allowed"].global = ORIGINAL_ALLOWED;
  result["editor.inlineSuggest.enabled"].workspace = true;
  return result;
}

/** Describes the first difference between two snapshots, or undefined when they match. */
function snapshotDifference(actual: Snapshot, expected: Snapshot): string | undefined {
  for (const key of Object.keys(expected)) {
    for (const level of ["global", "workspace"] as const) {
      if (!deepEqual(actual[key]?.[level], expected[key][level])) {
        return `${key} (${level}) is ${JSON.stringify(actual[key]?.[level])} but should be ${JSON.stringify(expected[key][level])}`;
      }
    }
  }
  return undefined;
}

function checkSnapshotRestored(): void {
  const difference = snapshotDifference(snapshot(), expectedSnapshot());
  check(difference === undefined, `Settings were not put back exactly: ${difference}`);
}

/** Puts every aiLockdown setting a step may have changed back to "not set". */
async function resetOwnSettings(): Promise<void> {
  for (const key of OWN_KEYS) {
    await setUser(`aiLockdown.${key}`, undefined);
  }
  await setWorkspace("aiLockdown.lockWhenOpened", undefined);
  await setUser("aiLockdown.extraExtensions", ORIGINAL_EXTRA);
  await setUser("aiLockdown.allowedExtensions", ORIGINAL_ALLOWED_EXTENSIONS);
}

async function ensureUnlocked(): Promise<void> {
  if (api.controller.locked || (await api.store.read()).locked) {
    await api.controller.unlock({ force: true, quiet: true });
  }
  stub.clearAnswers();
}

async function getApi(): Promise<AiLockdownApi> {
  const extension = vscode.extensions.getExtension<AiLockdownApi>(EXTENSION_ID);
  check(extension !== undefined, `${EXTENSION_ID} is not installed in this VS Code.`);
  const exported = await extension.activate();
  await exported.ready;
  return exported;
}

const pickLabel =
  (text: string) =>
  (items: vscode.QuickPickItem[]): vscode.QuickPickItem | undefined =>
    items.find((item) => item.label.includes(text));

const near = (actual: number | null, expected: number): boolean => actual !== null && Math.abs(actual - expected) < TIME_TOLERANCE_MS;

const shimPath = (name: string): string => path.join(api.guard.binFolder, name);

// --- The main phase -------------------------------------------------------------

async function mainPhase(rec: Recorder): Promise<void> {
  let knownBefore: string[] = [];
  let terminal: vscode.Terminal | undefined;

  await rec.step("the extension starts unlocked", async () => {
    api = await getApi();
    stub.install();
    check(!api.controller.locked, "The controller says locked at the start.");
    check(api.statusBar.text === "$(unlock) AI", `Status bar text is "${api.statusBar.text}".`);
    check(!fs.existsSync(api.guard.binFolder), "The shims folder exists before any lock.");
    const state = await api.store.read();
    check(!state.locked && !state.restorePending, "The saved state is not unlocked.");
  });
  if (api === undefined) {
    return;
  }

  await rec.step("the five made-up extensions are installed", () => {
    const missing = FAKE_IDS.filter((id) => vscode.extensions.getExtension(id) === undefined);
    check(missing.length === 0, `Not installed: ${missing.join(", ")}.`);
    const ghost = vscode.extensions.getExtension("fakeai.ghostwriter");
    check(ghost?.packageJSON?.displayName === "Fake Ghostwriter", "The ghostwriter's manifest was not read.");
  });

  await rec.step("the profile starts with the expected settings", () => {
    checkSnapshotRestored();
    knownBefore = CORE_KEYS.filter(isKnown);
    check(isKnown("chat.disableAIFeatures"), "chat.disableAIFeatures is not a known setting in this VS Code.");
    check(isKnown("editor.inlineSuggest.enabled"), "editor.inlineSuggest.enabled is not a known setting.");
  });

  await rec.step("the report before locking previews what will be blocked", () => {
    const report = api.controller.report();
    check(!report.locked, "report().locked is true.");
    const byId = new Map(report.extensions.map((item) => [item.id, item]));
    for (const id of BLOCKED_FAKES) {
      check(byId.get(id)?.status === "willBlock", `${id} should be "willBlock" but is ${byId.get(id)?.status}.`);
    }
    check(byId.get("fakeai.allowed-bot")?.status === "allowed", `fakeai.allowed-bot should be "allowed" but is ${byId.get("fakeai.allowed-bot")?.status}.`);
    check(!byId.has("plainco.formatter"), "The formatter (which only adds a Copilot tool) is listed as an AI extension.");
    check(byId.get("fakeai.ghostwriter")?.why === "detected", "The ghostwriter should be spotted as an AI tool.");
    check(byId.get("plainco.extra-tool")?.why === "extra", "The extra tool should be blocked because the settings name it.");
    const keys = report.settings.map((item) => item.key);
    check(keys.includes("chat.disableAIFeatures") && keys.includes("editor.inlineSuggest.enabled"), `Settings listed: ${keys.join(", ")}.`);
    check(report.terminalActive && report.terminalCount > 0, "The terminal guard is not part of the preview.");
  });

  // ---- Locking ----
  let lockMark = 0;
  await rec.step("lock() changes settings, blocks extensions and saves the state", async () => {
    lockMark = stub.mark();
    const outcome = await api.controller.lock();
    check(outcome === "locked", `lock() returned "${outcome}".`);
    check(api.controller.locked, "controller.locked is false after locking.");
    for (const key of ["chat.disableAIFeatures", "editor.inlineSuggest.enabled"]) {
      check(globalValue(key) === false || globalValue(key) === true, `${key} has no user value.`);
    }
    check(globalValue("chat.disableAIFeatures") === true, "chat.disableAIFeatures is not true at user level.");
    check(globalValue("editor.inlineSuggest.enabled") === false, "editor.inlineSuggest.enabled is not false at user level.");
    if (isKnown("chat.agent.enabled")) {
      check(globalValue("chat.agent.enabled") === false, "chat.agent.enabled is not false at user level.");
    }
    if (isKnown("chat.copilotCliCommand.enabled")) {
      check(globalValue("chat.copilotCliCommand.enabled") === false, "chat.copilotCliCommand.enabled is not false at user level.");
    }
    check(workspaceValue("editor.inlineSuggest.enabled") === false, "The workspace value of editor.inlineSuggest.enabled was not switched off.");
    check(workspaceValue("chat.disableAIFeatures") === undefined, "The workspace got a value for chat.disableAIFeatures it never had.");
    const state = readStateFile();
    check(state.locked && !state.restorePending, "The state file does not say locked.");
  });

  await rec.step("extensions.allowed keeps the user's entries and blocks the right extensions", () => {
    const allowed = globalValue("extensions.allowed") as Record<string, unknown> | undefined;
    check(allowed !== undefined, "extensions.allowed is not set at user level.");
    check(allowed["*"] === true, `"*" is ${JSON.stringify(allowed["*"])}.`);
    check(allowed["plainco.formatter"] === true, `plainco.formatter is ${JSON.stringify(allowed["plainco.formatter"])}, not true.`);
    for (const id of BLOCKED_FAKES) {
      check(allowed[id] === false, `${id} is ${JSON.stringify(allowed[id])}, not false.`);
    }
    check(!("fakeai.allowed-bot" in allowed), "fakeai.allowed-bot (the user's exception) was added to extensions.allowed.");
    check(allowed["github.copilot"] === false, "github.copilot is not blocked.");
    check(allowed["tabnine"] === false, "tabnine is not blocked.");
    const missing = AI_EXTENSIONS.map((entry) => normalizeId(entry.id)).filter((id) => allowed[id] !== false);
    check(missing.length === 0, `Catalog entries not blocked: ${missing.join(", ")}.`);
    const state = api.controller.current;
    check(state.blocked.some((entry) => entry.id === "fakeai.ghostwriter" && entry.why === "detected"), "The saved state does not list the ghostwriter as detected.");
  });

  await rec.step("a finished lock has every setting applied and is not marked pending", () => {
    const state = readStateFile();
    check(state.locked && !state.lockPending, "The state file still says the lock is pending.");
    check(state.settings.length > 0, "The state lists no settings.");
    for (const change of state.settings) {
      check(deepEqual(globalValue(change.key), change.locked), `${change.key} is ${JSON.stringify(globalValue(change.key))}, not its locked value.`);
    }
    for (const key of ["chat.agent.enabled", "chat.copilotCliCommand.enabled", "editor.inlineSuggest.enabled"].filter(isKnown)) {
      check(state.settings.some((change) => change.key === key), `${key} is not in the saved state.`);
    }
  });

  await rec.step("the status bar says locked and the restart prompt names the running extensions", async () => {
    check(api.statusBar.text === "$(lock) AI locked", `Status bar text is "${api.statusBar.text}".`);
    await waitFor(() => stub.find("info", "Fake Ghostwriter", lockMark).length > 0, 5000, "the restart prompt");
    const prompt = stub.find("info", "Fake Ghostwriter", lockMark)[0];
    check(prompt.actions.includes("Restart Extensions"), `The prompt offers: ${prompt.actions.join(", ")}.`);
    // Fake Helper Chat never started, so VS Code may unload it at once and it needs no restart.
    check(prompt.message.includes("Plain Extra Tool"), `The prompt says: ${prompt.message}`);
    check(api.controller.current.installedBlocked.some((entry) => entry.id === "fakeai.helper-chat"), "The state does not list the helper chat as an installed blocked extension.");
    check(!prompt.message.includes("Fake Allowed Bot"), "The prompt names the extension the user allowed.");
    check(stub.find("flash", "AI tools locked", lockMark).length > 0, "No confirmation was shown in the status bar.");
  });

  await rec.step("locking again reports already", async () => {
    const before = readStateFile();
    const outcome = await api.controller.lock();
    check(outcome === "already", `lock() returned "${outcome}".`);
    const after = readStateFile();
    check(before.lockId === after.lockId && deepEqual(before.settings, after.settings), "The second lock changed the saved state.");
  });

  // ---- Keeping the lock in place ----
  await rec.step("a locked user setting that is changed gets switched back", async () => {
    await setUser("chat.disableAIFeatures", false);
    await waitFor(() => globalValue("chat.disableAIFeatures") === true, ENFORCE_WAIT_MS, "chat.disableAIFeatures to be switched back to true");
    await waitFor(() => stub.find("info", "switched that setting back").length > 0, ENFORCE_WAIT_MS, "the 'switched back' message");
  });

  await rec.step("a removed allowlist entry is restored", async () => {
    const current = { ...(globalValue("extensions.allowed") as Record<string, unknown>) };
    delete current["github.copilot"];
    await setUser("extensions.allowed", current);
    await waitFor(
      () => (globalValue("extensions.allowed") as Record<string, unknown> | undefined)?.["github.copilot"] === false,
      ENFORCE_WAIT_MS,
      "github.copilot to be blocked again",
    );
    const allowed = globalValue("extensions.allowed") as Record<string, unknown>;
    check(allowed["plainco.formatter"] === true && allowed["fakeai.ghostwriter"] === false, "Other entries changed while restoring.");
  });

  await rec.step("a workspace override that turns a locked setting back on is switched back", async () => {
    await setWorkspace("editor.inlineSuggest.enabled", true);
    await waitFor(() => workspaceValue("editor.inlineSuggest.enabled") === false, ENFORCE_WAIT_MS, "the workspace value to be switched off again");
  });

  // ---- Terminal ----
  await rec.step("the shims folder holds a stand-in for each blocked command while locked", () => {
    check(fs.existsSync(api.guard.binFolder), "The shims folder does not exist.");
    for (const name of ["fake-ai-cli", "fake_agent", "copilot"]) {
      check(fs.existsSync(shimPath(name)), `No stand-in named ${name}.`);
    }
    check((fs.statSync(shimPath("fake-ai-cli")).mode & 0o111) !== 0, "The stand-in is not executable.");
    check(api.guard.isActive, "The guard is not active.");
  });

  await rec.step("a terminal command that starts a blocked tool is stopped by its stand-in (exit 126)", async () => {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    terminal = vscode.window.createTerminal({ name: "AI LockDown test", cwd: folder });
    terminal.show();
    try {
      await waitFor(() => terminal?.shellIntegration !== undefined, SHELL_WAIT_MS, "terminal shell integration");
    } catch (error) {
      throw new Error(
        `Shell integration never arrived in the terminal (${String(error)}). The terminal checks need zsh or bash with VS Code's shell integration working.`,
      );
    }
    await sleep(1000); // let the first prompt finish drawing
    const stopped = new Promise<StoppedTool>((resolve) => {
      const listener = api.guard.onDidStop((event) => {
        listener.dispose();
        resolve(event);
      });
    });
    const seen: string[] = [];
    const begin = Date.now();
    const watchers = [
      vscode.window.onDidStartTerminalShellExecution((item) => seen.push(`+${Date.now() - begin} ms start "${item.execution.commandLine.value}"`)),
      vscode.window.onDidEndTerminalShellExecution((item) => seen.push(`+${Date.now() - begin} ms end "${item.execution.commandLine.value}" code ${String(item.exitCode)}`)),
    ];
    terminal.sendText("fake-ai-cli");
    let event: StoppedTool;
    try {
      event = await withTimeout(stopped, BLOCK_WAIT_MS, "the guard to stop fake-ai-cli");
      await sleep(500);
    } finally {
      watchers.forEach((watcher) => watcher.dispose());
    }
    check(event.how === "blocked", `The tool was "${event.how}", not blocked by its stand-in. The terminal reported: ${seen.join("; ") || "nothing"}.`);
    check(event.name === "fake-ai-cli", `The stopped tool was named "${event.name}".`);
    await waitFor(() => stub.find("warn", "stopped fake-ai-cli").length > 0, 5000, "the 'stopped' message");
  });

  await rec.step("a running blocked tool is interrupted with Ctrl+C", async () => {
    check(terminal !== undefined, "There is no terminal (the previous step failed).");
    const active = terminal;
    const stopped = new Promise<StoppedTool>((resolve) => {
      const listener = api.guard.onDidStop((event) => {
        listener.dispose();
        resolve(event);
      });
    });
    const ended = new Promise<number | undefined>((resolve) => {
      const listener = vscode.window.onDidEndTerminalShellExecution((event) => {
        if (event.terminal === active && event.execution.commandLine.value.includes("sleep")) {
          listener.dispose();
          resolve(event.exitCode);
        }
      });
    });
    // What the terminal reported, to explain a failure.
    const seen: string[] = [];
    const watchers = [
      vscode.window.onDidStartTerminalShellExecution((event) => seen.push(`start "${event.execution.commandLine.value}"`)),
      vscode.window.onDidEndTerminalShellExecution((event) => seen.push(`end "${event.execution.commandLine.value}" code ${String(event.exitCode)}`)),
    ];
    const started = Date.now();
    active.sendText(`fake_agent() { sleep ${SLEEP_SECONDS}; }; fake_agent`);
    let event: StoppedTool;
    try {
      event = await withTimeout(stopped, BLOCK_WAIT_MS, "the guard to interrupt fake_agent");
    } catch (error) {
      throw new Error(`${String(error)} The terminal reported: ${seen.join("; ") || "nothing"}.`);
    } finally {
      watchers.forEach((watcher) => watcher.dispose());
    }
    check(event.how === "interrupted", `The tool was "${event.how}", not interrupted.`);
    const exitCode = await withTimeout(ended, BLOCK_WAIT_MS, "the sleeping command to end");
    const elapsed = Date.now() - started;
    check(elapsed < INTERRUPT_LIMIT_MS, `Stopping took ${elapsed} ms (the command would run for ${SLEEP_SECONDS} s).`);
    check(exitCode !== 0, `The command ended with exit code ${String(exitCode)} (expected a non-zero code after Ctrl+C).`);
    active.dispose();
    terminal = undefined;
  });

  // ---- Blocking more ----
  await rec.step("blockMore() adds an extension during a lock", async () => {
    const mark = stub.mark();
    const ok = await api.controller.blockMore(["plainco.formatter"]);
    check(ok, "blockMore() returned false during a lock that blocks extensions.");
    const allowed = globalValue("extensions.allowed") as Record<string, unknown>;
    check(allowed["plainco.formatter"] === false, `plainco.formatter is ${JSON.stringify(allowed["plainco.formatter"])} in extensions.allowed.`);
    check(api.controller.current.blocked.some((entry) => entry.id === "plainco.formatter"), "The saved state does not list it as blocked.");
    await waitFor(() => stub.find("info", "Plain Formatter", mark).length > 0, 5000, "the restart prompt for the newly blocked extension");
    check(readStateFile().blocked.some((entry) => entry.id === "plainco.formatter"), "The state file does not list it.");
  });

  // ---- Unlocking ----
  let unlockMark = 0;
  await rec.step("unlock() puts back every setting exactly as it was", async () => {
    unlockMark = stub.mark();
    const outcome = await api.controller.unlock();
    check(outcome === "unlocked", `unlock() returned "${outcome}".`);
    check(!api.controller.locked, "controller.locked is still true.");
    checkSnapshotRestored();
    check(globalValue("chat.disableAIFeatures") === undefined, "chat.disableAIFeatures was not removed from user settings.");
    check(globalValue("chat.agent.enabled") === true, "chat.agent.enabled is not true again.");
    check(deepEqual(globalValue("extensions.allowed"), ORIGINAL_ALLOWED), `extensions.allowed is ${JSON.stringify(globalValue("extensions.allowed"))}.`);
    check(workspaceValue("editor.inlineSuggest.enabled") === true, "The workspace value of editor.inlineSuggest.enabled is not true again.");
    check(globalValue("editor.inlineSuggest.enabled") === undefined, "The user value of editor.inlineSuggest.enabled was not removed.");
  });

  await rec.step("after unlocking: shims gone, status bar, saved state and restart prompt", async () => {
    check(!fs.existsSync(api.guard.binFolder), "The shims folder still exists.");
    check(!api.guard.isActive, "The guard is still active.");
    check(api.statusBar.text === "$(unlock) AI", `Status bar text is "${api.statusBar.text}".`);
    const state = readStateFile();
    check(!state.locked && !state.restorePending, "The state file does not say unlocked.");
    await waitFor(() => stub.find("info", "Restart extensions to turn", unlockMark).length > 0, 5000, "the unlock restart prompt");
    const prompt = stub.find("info", "Restart extensions to turn", unlockMark)[0];
    check(prompt.message.includes("Fake Ghostwriter") && prompt.actions.includes("Restart Extensions"), `The prompt says: ${prompt.message}`);
    await sleep(2500); // a late enforcement must not change anything now
    checkSnapshotRestored();
    check(!fs.existsSync(api.guard.binFolder), "The shims folder came back.");
  });

  await rec.step("unlocking when not locked reports notLocked", async () => {
    const outcome = await api.controller.unlock();
    check(outcome === "notLocked", `unlock() returned "${outcome}".`);
  });

  // ---- Timed lock ----
  await rec.step("a timed lock ends by itself", async () => {
    const start = Date.now();
    const outcome = await api.controller.lock({ minutes: SHORT_LOCK_MINUTES });
    check(outcome === "locked", `lock() returned "${outcome}".`);
    const state = api.controller.current;
    check(state.reason === "timed" && state.until !== null, "The lock is not marked as timed.");
    check(near(state.until, start + SHORT_LOCK_MINUTES * MINUTE_MS), `The end time is off: ${String(state.until)}.`);
    check(/^\$\(lock\) AI locked \d+s$/.test(api.statusBar.text), `Status bar text is "${api.statusBar.text}".`);
    await waitFor(() => !api.controller.locked, TIMED_END_WAIT_MS, "the timed lock to end");
    await waitFor(() => !readStateFile().locked && !readStateFile().restorePending, 5000, "the unlock to finish putting settings back");
    checkSnapshotRestored();
    // The timer unlocks on its own, so nothing can be awaited: the window finishes (status bar, then shims) a moment after the state file says unlocked.
    await waitFor(() => api.statusBar.text === "$(unlock) AI", 5000, `the status bar to say unlocked (it says "${api.statusBar.text}")`);
    await waitFor(() => !fs.existsSync(api.guard.binFolder), 5000, "the shims folder to be removed");
  });

  // ---- Early unlock off ----
  await rec.step("with early unlock off, a timed lock refuses to unlock and to get shorter", async () => {
    try {
      await setUser("aiLockdown.allowEarlyUnlock", false);
      const mark = stub.mark();
      check((await api.controller.lock({ minutes: 30 })) === "locked", "The timed lock did not start.");
      check(api.controller.current.allowEarlyUnlock === false, "The lock did not remember that early unlock is off.");
      const until = api.controller.current.until;
      check(until !== null, "The lock has no end time.");
      const unlocked = await api.controller.unlock();
      check(unlocked === "refused", `unlock() returned "${unlocked}".`);
      check(api.controller.locked, "The lock ended anyway.");
      check(stub.find("warn", "Early unlock was off", mark).length > 0, "No explanation was shown for the refused unlock.");
      const toggled = await vscode.commands.executeCommand("aiLockdown.toggle");
      check(toggled === "refused", `The toggle command returned "${String(toggled)}".`);
      const shorter = await api.controller.lock({ minutes: 5 });
      check(shorter === "refused", `Making it shorter returned "${shorter}".`);
      check(stub.find("warn", "can't be made shorter", mark).length > 0, "No explanation was shown for the refused change.");
      check(api.controller.current.until === until, "The end time changed.");
      const longer = await api.controller.lock({ minutes: 60 });
      check(longer === "updated", `Making it longer returned "${longer}".`);
      check(near(api.controller.current.until, Date.now() + 60 * MINUTE_MS), "The new end time is wrong.");
      check((await api.controller.unlock({ force: true, quiet: true })) === "unlocked", "A forced unlock did not work.");
    } finally {
      await ensureUnlocked();
      await resetOwnSettings();
    }
    checkSnapshotRestored();
  });

  // ---- Confirm before unlocking ----
  await rec.step("with confirmUnlock on, cancel keeps the lock and yes unlocks", async () => {
    try {
      await setUser("aiLockdown.confirmUnlock", true);
      await api.controller.lock({ quiet: true });
      stub.confirmAnswers = [false];
      const mark = stub.mark();
      const cancelled = await api.controller.unlock();
      check(cancelled === "cancelled", `unlock() returned "${cancelled}".`);
      check(api.controller.locked && readStateFile().locked, "The lock ended after cancelling.");
      check(stub.find("confirm", "Unlock AI tools?", mark).length === 1, "The confirmation was not shown once.");
      stub.confirmAnswers = [true];
      const unlocked = await api.controller.unlock();
      check(unlocked === "unlocked", `unlock() returned "${unlocked}".`);
    } finally {
      await ensureUnlocked();
      await resetOwnSettings();
    }
    checkSnapshotRestored();
  });

  // ---- Commands ----
  await rec.step("the toggle command locks and unlocks", async () => {
    const first = await vscode.commands.executeCommand("aiLockdown.toggle");
    check(first === "locked" && api.controller.locked, `The first toggle returned "${String(first)}".`);
    const second = await vscode.commands.executeCommand("aiLockdown.toggle");
    check(second === "unlocked" && !api.controller.locked, `The second toggle returned "${String(second)}".`);
    checkSnapshotRestored();
  });

  await rec.step("pressing toggle twice quickly locks, then unlocks", async () => {
    try {
      const both = await Promise.all([api.controller.toggle(), api.controller.toggle()]);
      check(both[0] === "locked" && both[1] === "unlocked", `The two toggles returned "${both.join('", "')}".`);
      check(!api.controller.locked && !readStateFile().locked, "The second toggle did not unlock.");
    } finally {
      await ensureUnlocked();
    }
    checkSnapshotRestored();
  });

  await rec.step("the lock and unlock commands work", async () => {
    await vscode.commands.executeCommand("aiLockdown.lock");
    check(api.controller.locked, "The lock command did not lock.");
    await vscode.commands.executeCommand("aiLockdown.unlock");
    check(!api.controller.locked, "The unlock command did not unlock.");
  });

  await rec.step("lockFor with a number of minutes locks for that long", async () => {
    const start = Date.now();
    await vscode.commands.executeCommand("aiLockdown.lockFor", 30);
    const state = api.controller.current;
    check(api.controller.locked && state.reason === "timed", "The lock did not start as a timed lock.");
    check(near(state.until, start + 30 * MINUTE_MS), `The end time is off: ${String(state.until)}.`);
    await ensureUnlocked();
  });

  await rec.step("lockFor's picker: until unlocked, custom length, a fixed length, and dismissing", async () => {
    const mark = stub.mark();
    stub.pickAnswers = [pickLabel("Until I unlock")];
    await vscode.commands.executeCommand("aiLockdown.lockFor");
    const picker = stub.find("pick", "Lock AI tools for", mark)[0];
    check(picker !== undefined, "The picker was not shown with the 'Lock AI tools for...' title.");
    const labels = picker.items.map((item) => item.label);
    check(labels.length === 8, `The picker offered ${labels.length} choices: ${labels.join(" | ")}.`);
    check(labels.some((label) => label.includes("25 minutes")) && labels.some((label) => label.includes("3 hours")), `Choices: ${labels.join(" | ")}.`);
    check(labels.some((label) => label.includes("Custom")), "No custom choice.");
    check(api.controller.locked && api.controller.current.until === null, "'Until I unlock' did not lock without an end time.");

    stub.pickAnswers = [pickLabel("Custom")];
    stub.inputAnswers = ["45m"];
    let start = Date.now();
    await vscode.commands.executeCommand("aiLockdown.lockFor");
    check(stub.find("pick", "How long should AI tools stay locked?", mark).length === 1, "The picker's title does not change while locked.");
    check(near(api.controller.current.until, start + 45 * MINUTE_MS), `The custom end time is off: ${String(api.controller.current.until)}.`);
    check(api.controller.current.reason === "timed", "The reason is not 'timed'.");

    stub.pickAnswers = [pickLabel("25 minutes")];
    start = Date.now();
    await vscode.commands.executeCommand("aiLockdown.lockFor");
    check(near(api.controller.current.until, start + 25 * MINUTE_MS), `The 25 minute end time is off: ${String(api.controller.current.until)}.`);

    const before = api.controller.current.until;
    stub.pickAnswers = [() => undefined];
    await vscode.commands.executeCommand("aiLockdown.lockFor");
    check(api.controller.current.until === before, "Dismissing the picker changed the lock.");

    stub.pickAnswers = [pickLabel("Custom")];
    stub.inputAnswers = [undefined];
    await vscode.commands.executeCommand("aiLockdown.lockFor");
    check(api.controller.current.until === before, "Cancelling the custom length changed the lock.");
    await ensureUnlocked();
  });

  await rec.step("showStatus lists what's locked and can lock and unlock from the list", async () => {
    let mark = stub.mark();
    stub.pickAnswers = [() => undefined];
    await vscode.commands.executeCommand("aiLockdown.showStatus");
    let list = stub.find("pick", "AI LockDown", mark)[0];
    check(list !== undefined, "showStatus did not show a list.");
    let labels = list.items.map((item) => item.label);
    for (const expected of ["AI tools are on", "Fake Ghostwriter", "Fake Helper Chat", "Plain Extra Tool", "AI command line tools", "Show the log"]) {
      check(labels.some((label) => label.includes(expected)), `The list has no "${expected}" item. Items: ${labels.join(" | ")}.`);
    }
    check(list.items.some((item) => item.kind === vscode.QuickPickItemKind.Separator && item.label === "Terminal"), "No Terminal heading.");
    const ghost = list.items.find((item) => item.label.includes("Fake Ghostwriter"));
    check(ghost?.detail?.startsWith("Blocked when you lock") === true, `The ghostwriter's detail is "${ghost?.detail}".`);
    const bot = list.items.find((item) => item.label.includes("Fake Allowed Bot"));
    check(bot?.detail?.startsWith("Never blocked") === true, `The allowed bot's detail is "${bot?.detail}".`);
    check(list.items.some((item) => item.detail === "chat.disableAIFeatures"), "The built-in AI setting is not listed.");

    stub.pickAnswers = [pickLabel("AI tools are on")];
    await vscode.commands.executeCommand("aiLockdown.showStatus");
    check(api.controller.locked, "Choosing 'AI tools are on' did not lock.");

    mark = stub.mark();
    stub.pickAnswers = [() => undefined];
    await vscode.commands.executeCommand("aiLockdown.showStatus");
    list = stub.find("pick", "AI LockDown", mark)[0];
    labels = list.items.map((item) => item.label);
    check(labels.some((label) => label.includes("AI tools are locked")), `Locked list items: ${labels.join(" | ")}.`);
    const blocked = list.items.find((item) => item.label.includes("Fake Ghostwriter"));
    check(blocked?.detail?.startsWith("Blocked:") === true, `While locked the ghostwriter's detail is "${blocked?.detail}".`);

    stub.pickAnswers = [pickLabel("AI tools are locked")];
    await vscode.commands.executeCommand("aiLockdown.showStatus");
    check(!api.controller.locked, "Choosing 'AI tools are locked' did not unlock.");
    checkSnapshotRestored();
  });

  await rec.step("blockExtension and allowExtension change the user's lists (and the preview)", async () => {
    try {
      stub.pickManyAnswers = [(items) => items.filter((item) => item.description === "plainco.formatter")];
      await vscode.commands.executeCommand("aiLockdown.blockExtension");
      const extra = config().get<string[]>("aiLockdown.extraExtensions") ?? [];
      check(extra.includes("plainco.formatter") && extra.includes("plainco.extra-tool"), `extraExtensions is ${JSON.stringify(extra)}.`);
      const report = api.controller.report();
      check(report.extensions.some((item) => item.id === "plainco.formatter" && item.status === "willBlock"), "The preview does not list the formatter as blocked.");

      stub.pickManyAnswers = [(items) => items.filter((item) => item.description === "fakeai.helper-chat")];
      await vscode.commands.executeCommand("aiLockdown.allowExtension");
      const allowed = config().get<string[]>("aiLockdown.allowedExtensions") ?? [];
      check(allowed.includes("fakeai.helper-chat") && allowed.includes("fakeai.allowed-bot"), `allowedExtensions is ${JSON.stringify(allowed)}.`);
      check(api.controller.report().extensions.some((item) => item.id === "fakeai.helper-chat" && item.status === "allowed"), "The preview does not show the helper chat as never blocked.");
    } finally {
      await resetOwnSettings();
      stub.clearAnswers();
    }
  });

  await rec.step("toggleWorkspaceAutoLock sets the workspace setting and locks with reason workspace", async () => {
    try {
      await vscode.commands.executeCommand("aiLockdown.toggleWorkspaceAutoLock");
      check(workspaceValue("aiLockdown.lockWhenOpened") === true, "aiLockdown.lockWhenOpened was not set in the workspace.");
      await waitFor(() => api.controller.locked, 10_000, "the workspace setting to lock AI tools");
      check(api.controller.current.reason === "workspace", `The lock reason is "${api.controller.current.reason}".`);
      await vscode.commands.executeCommand("aiLockdown.toggleWorkspaceAutoLock");
      check(workspaceValue("aiLockdown.lockWhenOpened") === undefined, "The workspace setting was not removed.");
      check(api.controller.locked, "Turning the setting off should not unlock.");
    } finally {
      await setWorkspace("aiLockdown.lockWhenOpened", undefined);
      await ensureUnlocked();
    }
    checkSnapshotRestored();
  });

  await rec.step("with blockExtensions off, locking changes settings only", async () => {
    try {
      await setUser("aiLockdown.blockExtensions", false);
      const mark = stub.mark();
      check((await api.controller.lock()) === "locked", "The lock did not start.");
      check(deepEqual(globalValue("extensions.allowed"), ORIGINAL_ALLOWED), `extensions.allowed changed to ${JSON.stringify(globalValue("extensions.allowed"))}.`);
      const state = api.controller.current;
      check(state.allowList === null && state.blocked.length === 0, "The state lists blocked extensions.");
      check(globalValue("chat.disableAIFeatures") === true, `The built-in AI setting was not changed (it is ${JSON.stringify(globalValue("chat.disableAIFeatures"))}).`);
      await sleep(500);
      check(stub.find("info", "Fake Ghostwriter", mark).length === 0, "A restart prompt was shown although no extension is blocked.");
      check(api.controller.report().extensions.length <= 1, "The report lists blocked extensions.");
      check((await api.controller.unlock()) === "unlocked", "The unlock did not work.");
    } finally {
      await ensureUnlocked();
      await resetOwnSettings();
    }
    checkSnapshotRestored();
  });

  await rec.step("with restartExtensions set to never, the prompt has no restart button", async () => {
    try {
      await setUser("aiLockdown.restartExtensions", "never");
      const mark = stub.mark();
      await api.controller.lock({ quiet: true });
      await waitFor(() => stub.find("info", "next time VS Code starts", mark).length > 0, 5000, "the 'never restart' message");
      check(stub.find("info", "next time VS Code starts", mark)[0].actions.length === 0, "The message offers a button.");
      await api.controller.unlock({ quiet: true });
    } finally {
      await ensureUnlocked();
      await resetOwnSettings();
    }
    checkSnapshotRestored();
  });

  // ---- An unlock that was cut off ----
  /** Saves the state as an unlock that stopped half way (settings still changed). */
  const simulateCutOff = async (): Promise<void> => {
    const saved = await api.store.read();
    check(saved.locked, "There is no lock to cut off.");
    await api.store.write({ ...saved, locked: false, restorePending: true, updatedAt: Date.now(), updatedBy: "cut-off-test" });
  };

  await rec.step("a cut-off unlock is finished by the next lock before it locks again", async () => {
    try {
      await api.controller.lock({ quiet: true });
      await simulateCutOff();
      check((await api.controller.lock({ quiet: true })) === "locked", "The new lock did not start.");
      const state = readStateFile();
      check(state.locked && !state.restorePending, "The state file is not a clean new lock.");
      check(state.allowList?.had === true && deepEqual(state.allowList.previous, ORIGINAL_ALLOWED), "The new lock saved the locked allowlist as the user's own value.");
      const agent = state.settings.find((change) => change.key === "chat.agent.enabled");
      check(agent === undefined || agent.previous === true, "The new lock saved the locked chat.agent.enabled value as the user's own.");
      check(state.settings.length > 0 && deepEqual(state.settings.map((change) => change.key).sort(), api.controller.current.settings.map((change) => change.key).sort()), "The controller and the file disagree.");
      await api.controller.unlock({ quiet: true });
    } finally {
      await ensureUnlocked();
    }
    checkSnapshotRestored();
  });

  await rec.step("a cut-off unlock is finished when the window starts (init)", async () => {
    try {
      await api.controller.lock({ quiet: true });
      await simulateCutOff();
      await api.controller.init();
      check(!api.controller.locked, "The controller is still locked.");
      const state = readStateFile();
      check(!state.locked && !state.restorePending, "The state file does not say unlocked.");
      checkSnapshotRestored();
      check(!fs.existsSync(api.guard.binFolder), "The shims folder still exists.");
    } finally {
      await ensureUnlocked();
    }
  });

  await rec.step("a cut-off unlock is finished by unlock()", async () => {
    try {
      await api.controller.lock({ quiet: true });
      await simulateCutOff();
      const outcome = await api.controller.unlock({ quiet: true });
      check(outcome === "unlocked", `unlock() returned "${outcome}".`);
      const state = readStateFile();
      check(!state.locked && !state.restorePending, "The state file does not say unlocked.");
    } finally {
      await ensureUnlocked();
    }
    checkSnapshotRestored();
  });

  await rec.step("an unfinished lock is finished when the window starts (init)", async () => {
    try {
      await api.controller.lock({ quiet: true });
      const saved = await api.store.read();
      check(saved.locked && !saved.lockPending, "There is no finished lock to cut off.");
      // Undo what the lock applied and mark it pending, as if VS Code had restarted its extensions mid-lock.
      await setUser("chat.disableAIFeatures", undefined);
      await setUser("chat.agent.enabled", true);
      await setUser("editor.inlineSuggest.enabled", undefined);
      await setUser("extensions.allowed", ORIGINAL_ALLOWED);
      await api.store.write({ ...saved, lockPending: true, updatedAt: Date.now(), updatedBy: "cut-off-test" });
      await api.controller.init();
      check(api.controller.locked, "The controller is not locked after finishing the lock.");
      const state = readStateFile();
      check(state.locked && !state.lockPending, "The state file still says the lock is pending.");
      check(globalValue("chat.disableAIFeatures") === true, "chat.disableAIFeatures was not applied.");
      check(globalValue("chat.agent.enabled") === false, "chat.agent.enabled was not applied.");
      check(globalValue("editor.inlineSuggest.enabled") === false, "editor.inlineSuggest.enabled was not applied.");
      const allowed = globalValue("extensions.allowed") as Record<string, unknown> | undefined;
      check(allowed?.["github.copilot"] === false && allowed["fakeai.ghostwriter"] === false && allowed["plainco.formatter"] === true, "extensions.allowed was not blocked again.");
      check(api.guard.isActive, "The terminal guard is not active.");
      check((await api.controller.unlock({ quiet: true })) === "unlocked", "unlock() did not unlock.");
    } finally {
      await ensureUnlocked();
    }
    checkSnapshotRestored();
  });

  // ---- Clean up, then end locked for the restart phase ----
  await rec.step("every aiLockdown setting is back to what it was", async () => {
    await ensureUnlocked();
    await resetOwnSettings();
    const leftovers = OWN_KEYS.filter((key) => config().inspect(`aiLockdown.${key}`)?.globalValue !== undefined || config().inspect(`aiLockdown.${key}`)?.workspaceValue !== undefined);
    check(leftovers.length === 0, `Still set: ${leftovers.join(", ")}.`);
    check(deepEqual(globalValue("aiLockdown.extraExtensions"), ORIGINAL_EXTRA), "extraExtensions changed.");
    check(deepEqual(globalValue("aiLockdown.allowedExtensions"), ORIGINAL_ALLOWED_EXTENSIONS), "allowedExtensions changed.");
    check(deepEqual(globalValue("aiLockdown.extraTerminalCommands"), ["fake-ai-cli", "fake_agent"]), "extraTerminalCommands changed.");
    checkSnapshotRestored();
    check(knownBefore.includes("chat.disableAIFeatures"), "chat.disableAIFeatures was not known at the start.");
  });

  await rec.step("the last step locks so the next VS Code start begins locked", async () => {
    check((await api.controller.lock()) === "locked", "The final lock did not start.");
    check(readStateFile().locked, "The state file does not say locked.");
    check(api.statusBar.text === "$(lock) AI locked", `Status bar text is "${api.statusBar.text}".`);
    await sleep(STORAGE_FLUSH_MS);
  });
}

// --- The restart phase ----------------------------------------------------------

async function restartPhase(rec: Recorder): Promise<void> {
  await rec.step("the extension starts and is still locked", async () => {
    api = await getApi();
    stub.install();
    check(api.controller.locked, "The controller is not locked after the restart.");
    check(readStateFile().locked, "The state file does not say locked.");
    check(api.statusBar.text === "$(lock) AI locked", `Status bar text is "${api.statusBar.text}".`);
    check(fs.existsSync(api.guard.binFolder) && fs.existsSync(shimPath("fake-ai-cli")), "The shims were not set up again at start.");
    check(globalValue("chat.disableAIFeatures") === true, "The locked settings are gone.");
  });
  if (api === undefined) {
    return;
  }

  await rec.step("blocked extensions did not load", () => {
    const loaded = BLOCKED_FAKES.filter((id) => vscode.extensions.getExtension(id) !== undefined);
    check(loaded.length === 0, `These blocked extensions are still loaded: ${loaded.join(", ")}.`);
  });

  await rec.step("allowed and everyday extensions still load", () => {
    const missing = KEPT_FAKES.filter((id) => vscode.extensions.getExtension(id) === undefined);
    check(missing.length === 0, `These extensions should have loaded: ${missing.join(", ")}.`);
  });

  await rec.step("the report shows the blocked extensions as blocked", () => {
    const report = api.controller.report();
    check(report.locked, "report().locked is false.");
    const byId = new Map(report.extensions.map((item) => [item.id, item]));
    for (const id of BLOCKED_FAKES) {
      check(byId.get(id)?.status === "blocked", `${id} is "${byId.get(id)?.status}" in the report.`);
    }
    check(byId.get("fakeai.allowed-bot")?.status === "allowed", `fakeai.allowed-bot is "${byId.get("fakeai.allowed-bot")?.status}" in the report.`);
    check(!byId.has("plainco.formatter"), "The formatter is listed in the report.");
  });

  await rec.step("unlock() restores everything and offers a restart", async () => {
    const mark = stub.mark();
    const outcome = await api.controller.unlock();
    check(outcome === "unlocked", `unlock() returned "${outcome}".`);
    checkSnapshotRestored();
    check(!fs.existsSync(api.guard.binFolder), "The shims folder still exists.");
    check(api.statusBar.text === "$(unlock) AI", `Status bar text is "${api.statusBar.text}".`);
    await waitFor(() => stub.find("info", "Restart extensions to turn", mark).length > 0, 5000, "the unlock restart prompt");
    const prompt = stub.find("info", "Restart extensions to turn", mark)[0];
    check(prompt.message.includes("Fake Ghostwriter") && prompt.actions.includes("Restart Extensions"), `The prompt says: ${prompt.message}`);
  });
}

// --- The after phase ------------------------------------------------------------

async function afterPhase(rec: Recorder): Promise<void> {
  await rec.step("the extension starts unlocked", async () => {
    api = await getApi();
    stub.install();
    check(!api.controller.locked, "The controller is locked.");
    check(!readStateFile().locked, "The state file says locked.");
    check(api.statusBar.text === "$(unlock) AI", `Status bar text is "${api.statusBar.text}".`);
  });
  if (api === undefined) {
    return;
  }

  await rec.step("all five made-up extensions are back", () => {
    const missing = FAKE_IDS.filter((id) => vscode.extensions.getExtension(id) === undefined);
    check(missing.length === 0, `Still missing: ${missing.join(", ")}.`);
  });

  await rec.step("settings and shims are as they were before any lock", () => {
    checkSnapshotRestored();
    check(!fs.existsSync(api.guard.binFolder), "The shims folder exists.");
    check(!api.guard.isActive, "The guard is active.");
  });
}

export async function run(): Promise<void> {
  const phase = process.env.AILOCKDOWN_TEST_PHASE ?? "main";
  const rec = new Recorder(phase, process.env.AILOCKDOWN_TEST_RESULTS);
  rec.save();
  if (phase === "main") {
    await mainPhase(rec);
  } else if (phase === "restart") {
    await restartPhase(rec);
  } else if (phase === "after") {
    await afterPhase(rec);
  } else {
    await rec.step(`phase "${phase}" is known`, () => check(false, "Unknown phase."));
  }
  rec.finish();
}
