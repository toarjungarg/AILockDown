// Locks and unlocks AI tools, keeps every VS Code window in step, and keeps
// the lock in place until it's unlocked.
//
// Locking:   save the old values first (marked "lock pending"), then change
//            settings, block extensions and turn on the terminal guard, and
//            only then change the settings that make VS Code restart its
//            extension host (chat.disableAIFeatures). Last of all the state
//            is marked complete. A lock that gets cut off (the restart
//            stops this extension mid-way) is finished the next time it starts.
// Unlocking: mark the state "restoring" (so no window switches things back
//            on its own), put the old values back (restart-causing settings
//            last), then mark it unlocked.
//            An unlock that gets cut off is finished the next time VS Code opens.

import * as vscode from "vscode";
import { AI_EXTENSIONS } from "../catalog/aiTools";
import { ALLOWED_EXTENSIONS_SETTING, mergeBlocks, planAllowList, restoreAllowList } from "../core/allowList";
import { computeBlocked, coveringRule, installedBlockedBy } from "../core/blocking";
import { deepEqual } from "../core/equal";
import { endTime, formatRemaining } from "../core/duration";
import { anyRuleCovers, ruleCovers } from "../core/ids";
import { type BlockedExtension, type LockReason, type LockState, STATE_VERSION, needsLockResume, newLockId, sameVersion, unlockedState } from "../core/state";
import { terminalCommandCount } from "../core/terminalRules";
import { workspaceKey } from "../core/workspaceRecord";
import { errorText, log } from "../log";
import { dialogs } from "../ui/dialogs";
import { type LockStatusBar, clockTime } from "../ui/statusBar";
import { SECTION, readConfig } from "./config";
import { effectiveAllowList, installedExtensions, readAllowList, runningBlocked, writeAllowList } from "./extensionLock";
import {
  catalogSetting,
  enforceUserSettings,
  isKnownSetting,
  planUserSettings,
  planWorkspaceOverrides,
  restoreValues,
  settingsToLock,
  splitRestart,
  writeLocked,
} from "./settingsLock";
import type { StateStore } from "./stateStore";
import type { TerminalGuard } from "./terminalGuard";

/** Wait this long (plus up to ENFORCE_JITTER_MS) after a settings change before switching it back. */
const ENFORCE_DELAY_MS = 700;
const ENFORCE_JITTER_MS = 600;
/** Windows wait up to this much extra when a timed lock ends, so they don't all unlock at once. */
const TIMER_JITTER_MS = 800;
/** The longest wait setTimeout accepts. */
const MAX_TIMEOUT_MS = 2_147_483_647;
/** Show the "switched that setting back" message at most this often. */
const ENFORCE_NOTICE_COOLDOWN_MS = 60_000;
/** Pause before restarting extensions on the "always" setting. */
const RESTART_DELAY_MS = 500;

const WELCOME_KEY = "aiLockdown.welcomed";
const RESTART_COMMAND = "workbench.action.restartExtensionHost";
const RESTART_LABEL = "Restart Extensions";
const Global = vscode.ConfigurationTarget.Global;
const Workspace = vscode.ConfigurationTarget.Workspace;

export type LockOutcome = "locked" | "updated" | "already" | "refused";
export type UnlockOutcome = "unlocked" | "notLocked" | "refused" | "cancelled";

export interface LockOptions {
  /** Minutes until it unlocks by itself. null: until unlocked. Left out: until unlocked, and an existing lock stays as it is. */
  minutes?: number | null;
  reason?: LockReason;
  /** No confirmation in the status bar. */
  quiet?: boolean;
}

export interface UnlockOptions {
  /** Skip the early-unlock rule and the "Are you sure?" box (used when a timed lock ends). */
  force?: boolean;
  reason?: "manual" | "timer";
  quiet?: boolean;
}

export interface StatusReport {
  locked: boolean;
  state: LockState;
  settings: { key: string; label: string }[];
  extensions: { id: string; name: string; status: "blocked" | "willBlock" | "allowed"; why?: BlockedExtension["why"] }[];
  notInstalled: { id: string; name: string }[];
  terminalCount: number;
  terminalActive: boolean;
}

/** "A", "A and B", "A, B and C", "A, B and 3 more". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) {
    return names[0] ?? "";
  }
  if (names.length <= 3) {
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export class LockController implements vscode.Disposable {
  readonly selfId: string;
  private state: LockState = unlockedState();
  private queue: Promise<unknown> = Promise.resolve();
  private timer: unknown;
  private enforceTimer: unknown;
  private lastEnforceNotice = 0;
  private ready = false;
  private readonly sessionId = vscode.env.sessionId;
  private readonly changed = new vscode.EventEmitter<LockState>();
  /** Fires after this window has caught up with a new lock state. */
  readonly onDidChange = this.changed.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: StateStore,
    private readonly guard: TerminalGuard,
    private readonly statusBar: LockStatusBar,
  ) {
    this.selfId = context.extension.id;
    this.disposables.push(
      this.changed,
      store.watch(() => void this.refresh()),
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChange(event)),
      vscode.extensions.onDidChange(() => void this.onExtensionsChange()),
      vscode.window.onDidChangeWindowState((window) => {
        if (window.focused) {
          void this.refresh();
        }
      }),
    );
  }

  get current(): LockState {
    return this.state;
  }

  get locked(): boolean {
    return this.state.locked;
  }

  /** Runs one change at a time in this window (and, with store.whileBusy, across windows). */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private stamp(state: LockState): LockState {
    return { ...state, updatedAt: Date.now(), updatedBy: this.sessionId };
  }

  // --- Starting up ----------------------------------------------------------

  /** Catches up with the saved state when the window opens. */
  async init(): Promise<void> {
    await this.exclusive(() =>
      this.store.whileBusy(async () => {
        let state = await this.store.read();
        if (state.restorePending) {
          log.warn("An earlier unlock didn't finish, so AI LockDown is finishing it now.");
          await this.restoreEverything(state);
          state = this.stamp(unlockedState());
          await this.store.write(state);
        }
        if (needsLockResume(state)) {
          log.warn("An earlier lock didn't finish (VS Code probably restarted its extensions), so AI LockDown is finishing it now.");
          await this.completeLock(state, unlockedState(), true);
        } else {
          await this.applyLocal(state, unlockedState());
        }
      }),
    );
    this.ready = true;
    const state = this.state;
    if (state.locked && state.until !== null && state.until <= Date.now()) {
      await this.unlock({ force: true, reason: "timer" });
    } else if (!state.locked && readConfig().lockWhenOpened) {
      await this.lock({ reason: "workspace" });
    } else if (!state.locked && this.context.globalState.get<boolean>(WELCOME_KEY) !== true) {
      await this.context.globalState.update(WELCOME_KEY, true);
      const keys = process.platform === "darwin" ? "Cmd+Alt+Shift+L" : "Ctrl+Alt+Shift+L";
      void dialogs.info(`AI LockDown is ready. Click "AI" in the status bar (or press ${keys}) to lock your AI tools.`, "Lock Now").then((choice) => {
        if (choice === "Lock Now") {
          void this.lock();
        }
      });
    }
  }

  // --- Locking --------------------------------------------------------------

  /**
   * Locks if unlocked, unlocks if locked. The choice is made inside the queue,
   * after earlier changes have finished, so pressing it twice quickly locks
   * and then unlocks.
   */
  async toggle(): Promise<LockOutcome | UnlockOutcome> {
    return this.exclusive(async () => {
      const saved = await this.store.read();
      if (!saved.locked) {
        return this.store.whileBusy(() => this.lockNow({}));
      }
      const stopped = await this.askBeforeUnlock(saved, {});
      return stopped ?? this.store.whileBusy(() => this.unlockNow({}));
    });
  }

  async lock(options: LockOptions = {}): Promise<LockOutcome> {
    return this.exclusive(() => this.store.whileBusy(() => this.lockNow(options)));
  }

  private async lockNow(options: LockOptions): Promise<LockOutcome> {
    const problems: string[] = [];
    const now = Date.now();
    const minutes = options.minutes ?? null;
    const until = minutes !== null && minutes > 0 ? endTime(now, minutes) : null;
    let current = await this.store.read();
    if (current.restorePending) {
      // An unlock was cut off; finish it before starting a new lock.
      await this.restoreEverything(current);
      current = this.stamp(unlockedState());
      await this.store.write(current);
    }
    if (needsLockResume(current)) {
      // An earlier lock was cut off; finish it first.
      log.warn("An earlier lock didn't finish, so AI LockDown is finishing it now.");
      current = await this.completeLock(current, current, true);
    }

    if (current.locked) {
      if (options.minutes === undefined) {
        await this.catchUp(current);
        return "already";
      }
      if (current.until !== null && !current.allowEarlyUnlock && until !== null && until < current.until) {
        await this.catchUp(current);
        void dialogs.warn(`This lock can't be made shorter: early unlock was off when it started. It ends at ${clockTime(current.until)}.`);
        return "refused";
      }
      const reason: LockReason = until !== null ? "timed" : current.reason === "timed" ? "manual" : current.reason;
      const updated = this.stamp({ ...current, until, reason });
      await this.store.write(updated);
      await this.applyLocal(updated, current);
      log.info(until === null ? "The lock now lasts until it's unlocked." : `The lock now ends at ${new Date(until).toISOString()}.`);
      if (options.quiet !== true) {
        dialogs.flash(until === null ? "$(lock) AI tools stay locked until you unlock them" : `$(lock) AI tools stay locked until ${clockTime(until)}`);
      }
      return "updated";
    }

    const config = readConfig();
    const installed = installedExtensions(this.selfId);
    const blocked = config.blockExtensions
      ? computeBlocked(AI_EXTENSIONS, installed, {
          detect: config.detectAIExtensions,
          extra: config.extraExtensions,
          allowed: config.allowedExtensions,
          selfId: this.selfId,
        })
      : [];
    const state: LockState = this.stamp({
      version: STATE_VERSION,
      locked: true,
      lockId: newLockId(),
      lockedAt: now,
      until,
      allowEarlyUnlock: config.allowEarlyUnlock,
      reason: options.reason ?? (until !== null ? "timed" : "manual"),
      settings: planUserSettings(settingsToLock(config)),
      allowList: blocked.length > 0 ? planAllowList(readAllowList(), blocked.map((entry) => entry.id)) : null,
      blocked,
      installedBlocked: installedBlockedBy(blocked, installed),
      blockTerminal: config.blockTerminalTools,
      extraCommands: [...config.extraTerminalCommands],
      restorePending: false,
      lockPending: true,
      updatedAt: 0,
      updatedBy: "",
    });

    // The old values are saved before anything changes, so an unlock can always put them back.
    // "lockPending" stays on until every change below is done, so a lock that gets cut off can be finished.
    await this.store.write(state);
    this.state = state;

    const saved = await this.completeLock(state, current, false, problems);
    log.info(`Locked AI tools${until === null ? "" : ` until ${new Date(until).toISOString()}`} (${saved.reason}).`);

    if (problems.length > 0) {
      void dialogs
        .warn(
          `AI tools are locked, but these settings couldn't be changed: ${problems.join(", ")}. If settings.json has errors or unsaved changes, fix it, then unlock and lock again.`,
          "Show Log",
        )
        .then((choice) => {
          if (choice === "Show Log") {
            log.show();
          }
        });
    } else if (options.quiet !== true) {
      dialogs.flash(until === null ? "$(lock) AI tools locked" : `$(lock) AI tools locked until ${clockTime(until)}`);
    }
    return "locked";
  }

  /**
   * Applies a lock that is saved as "pending": ordinary settings, extensions.allowed,
   * the terminal guard and workspace settings, then the settings that make VS Code
   * restart its extension host, then marks the lock complete. If that restart
   * stops this extension part-way, the next start calls this again with
   * `resuming` set. Everything here only writes what is still missing, so it can
   * run more than once. Returns the final saved state.
   */
  private async completeLock(pending: LockState, previous: LockState, resuming: boolean, problems: string[] = []): Promise<LockState> {
    const state: LockState = { ...pending, settings: [...pending.settings] };
    const { normal, restart } = splitRestart(state.settings);
    const dropSettings = (failed: { key: string }[]): void => {
      if (failed.length > 0) {
        state.settings = state.settings.filter((change) => !failed.some((item) => item.key === change.key));
        problems.push(...failed.map((item) => item.key));
      }
    };

    dropSettings(await writeLocked(normal, Global));
    if (state.allowList !== null) {
      try {
        if (resuming) {
          // The list may be half done, or still the user's own, so add only what is missing.
          const merged = mergeBlocks(state.allowList, readAllowList(), state.blocked.map((entry) => entry.id));
          if (merged.changed) {
            await writeAllowList(merged.value);
            log.info("Finished blocking extensions in extensions.allowed.");
          }
          state.allowList = merged.change;
        } else {
          await writeAllowList(state.allowList.written);
          log.info(`Blocked ${plural(state.blocked.length, "extension rule")} in extensions.allowed (${plural(state.installedBlocked.length, "installed extension")}).`);
        }
        if (!deepEqual(effectiveAllowList(), state.allowList.written)) {
          log.warn("VS Code uses a different allowed-extensions list (probably set by an organization), so AI extensions may not be blocked.");
        }
      } catch (error) {
        log.warn(`Couldn't change extensions.allowed: ${errorText(error)}`);
        problems.push(ALLOWED_EXTENSIONS_SETTING);
        state.allowList = null;
        state.blocked = [];
        state.installedBlocked = [];
      }
    }
    // Everything except the restart-causing settings is now recorded, so a restart from here on loses nothing.
    const recorded = this.stamp(state);
    await this.store.write(recorded);
    await this.applyLocal(recorded, previous);

    // These make VS Code restart its extension host, so they go last.
    const failedLate = await writeLocked(restart, Global);
    dropSettings(failedLate);
    const done = this.stamp({ ...state, lockPending: false });
    await this.store.write(done);
    await this.applyLocal(done, recorded);
    if (resuming) {
      log.info("Finished the lock.");
      if (problems.length > 0) {
        log.warn(`These settings couldn't be changed: ${problems.join(", ")}.`);
      }
    }
    return done;
  }

  /** Blocks more extensions during the current lock. False when there's no lock that blocks extensions. */
  async blockMore(ids: readonly string[]): Promise<boolean> {
    return this.exclusive(() =>
      this.store.whileBusy(async () => {
        const state = await this.store.read();
        if (!state.locked || state.restorePending || state.allowList === null) {
          return false;
        }
        const entries = computeBlocked([], installedExtensions(this.selfId), { detect: false, extra: ids, allowed: [], selfId: this.selfId }).filter(
          (entry) => !state.blocked.some((existing) => ruleCovers(existing.id, entry.id)),
        );
        if (entries.length > 0) {
          await this.addToLock(state, entries);
        }
        return true;
      }),
    );
  }

  private async addToLock(state: LockState, entries: BlockedExtension[]): Promise<void> {
    if (state.allowList === null) {
      return;
    }
    const blocked = [...state.blocked, ...entries];
    const merged = mergeBlocks(state.allowList, readAllowList(), blocked.map((entry) => entry.id));
    if (merged.changed) {
      await writeAllowList(merged.value);
    }
    const newlyBlocked = installedBlockedBy(entries, installedExtensions(this.selfId)).filter(
      (entry) => !state.installedBlocked.some((existing) => existing.id === entry.id),
    );
    const next = this.stamp({ ...state, allowList: merged.change, blocked, installedBlocked: [...state.installedBlocked, ...newlyBlocked] });
    await this.store.write(next);
    await this.applyLocal(next, state);
    log.info(`Also blocked: ${entries.map((entry) => entry.id).join(", ")}.`);
    const running = runningBlocked(entries, this.selfId);
    if (running.length > 0) {
      void this.offerRestart("lock", running.map((entry) => entry.name));
    }
  }

  // --- Unlocking ------------------------------------------------------------

  /** The message when a timed lock can't be ended early, or undefined if it can. */
  private earlyUnlockRefusal(state: LockState): string | undefined {
    if (state.locked && state.until !== null && state.until > Date.now() && !state.allowEarlyUnlock) {
      return `AI tools stay locked until ${clockTime(state.until)} (${formatRemaining(state.until - Date.now())} left). Early unlock was off when this lock started.`;
    }
    return undefined;
  }

  /**
   * The early-unlock rule and the "Are you sure?" box. Returns what unlock()
   * should answer if it must stop here, or undefined to go ahead.
   */
  private async askBeforeUnlock(saved: LockState, options: UnlockOptions): Promise<"refused" | "cancelled" | undefined> {
    const refusal = this.earlyUnlockRefusal(saved);
    if (refusal !== undefined) {
      if (options.quiet !== true) {
        void dialogs.warn(refusal);
      }
      return "refused";
    }
    if (readConfig().confirmUnlock && !(await dialogs.confirm("Unlock AI tools?", "Your AI tools will turn back on.", "Unlock"))) {
      return "cancelled";
    }
    return undefined;
  }

  async unlock(options: UnlockOptions = {}): Promise<UnlockOutcome> {
    if (options.force !== true) {
      const saved = await this.store.read();
      if (!saved.locked && !saved.restorePending) {
        await this.exclusive(() => this.catchUp(saved));
        return "notLocked";
      }
      const stopped = await this.askBeforeUnlock(saved, options);
      if (stopped !== undefined) {
        return stopped;
      }
    }
    return this.exclusive(() => this.store.whileBusy(() => this.unlockNow(options)));
  }

  private async unlockNow(options: UnlockOptions): Promise<UnlockOutcome> {
    const current = await this.store.read();
    if (!current.locked && !current.restorePending) {
      await this.catchUp(current);
      return "notLocked";
    }
    if (options.force !== true && this.earlyUnlockRefusal(current) !== undefined) {
      return "refused";
    }
    const restoring = this.stamp({ ...current, locked: false, restorePending: true });
    await this.store.write(restoring);
    this.state = restoring;
    const problems = await this.restoreEverything(current);
    const done = this.stamp(unlockedState());
    await this.store.write(done);
    await this.applyLocal(done, current);
    log.info(`Unlocked AI tools (${options.reason === "timer" ? "the time was up" : "unlocked by hand"}).`);

    if (problems.length > 0) {
      void dialogs.warn(`AI tools are unlocked, but these settings couldn't be put back: ${problems.join(", ")}. The log has details.`, "Show Log").then((choice) => {
        if (choice === "Show Log") {
          log.show();
        }
      });
    } else if (options.reason === "timer") {
      if (current.installedBlocked.length === 0) {
        void dialogs.info("Your timed AI lock is over. AI tools are back on.");
      }
    } else if (options.quiet !== true) {
      dialogs.flash("$(unlock) AI tools unlocked");
    }
    return "unlocked";
  }

  /**
   * Puts back everything a lock changed. Returns the settings that couldn't be put back.
   * The settings that make VS Code restart its extension host come last, so a
   * restart there leaves nothing undone (the unlock is finished at the next start).
   */
  private async restoreEverything(state: LockState): Promise<string[]> {
    const { normal, restart } = splitRestart(state.settings);
    const result = await restoreValues(normal, Global);
    const problems = [...result.failed];
    if (state.allowList !== null) {
      const currentList = readAllowList();
      const decision = restoreAllowList(state.allowList, currentList);
      if (deepEqual(currentList, state.allowList.had ? state.allowList.previous : undefined)) {
        // Already back as it was (an unlock that was cut off got this far, or the lock never reached it).
        log.info("extensions.allowed is already back as it was.");
      } else if (decision.action === "skip") {
        log.info("Left extensions.allowed as it is: it was replaced during the lock.");
      } else {
        try {
          await writeAllowList(decision.value);
          log.info(decision.action === "restore" ? "Put extensions.allowed back as it was." : "Took AI LockDown's entries out of extensions.allowed and kept your other edits.");
        } catch (error) {
          log.warn(`Couldn't put back extensions.allowed: ${errorText(error)}`);
          problems.push(ALLOWED_EXTENSIONS_SETTING);
        }
      }
    }
    await this.restoreWorkspaceOverrides();
    const late = await restoreValues(restart, Global);
    problems.push(...late.failed);
    return problems;
  }

  // --- Keeping windows in step ----------------------------------------------

  /** Reads the shared state and catches up if another window changed it. */
  async refresh(): Promise<void> {
    if (!this.ready) {
      return;
    }
    await this.exclusive(async () => this.catchUp(await this.store.read()));
  }

  private async catchUp(state: LockState): Promise<void> {
    if (!sameVersion(state, this.state)) {
      await this.applyLocal(state, this.state);
    }
  }

  /** Makes this window match `state`: status bar, terminal guard, timer, workspace settings. */
  private async applyLocal(state: LockState, previous: LockState): Promise<void> {
    this.state = state;
    await vscode.commands.executeCommand("setContext", "aiLockdown.locked", state.locked);
    this.statusBar.update(state, this.summary(state));
    this.scheduleTimer(state);
    try {
      await this.guard.setActive(state.locked && state.blockTerminal, state.extraCommands);
    } catch (error) {
      log.error(`Couldn't update the terminal guard: ${errorText(error)}`);
    }
    try {
      if (state.locked) {
        await this.applyWorkspaceOverrides(state);
      } else {
        await this.restoreWorkspaceOverrides();
      }
    } catch (error) {
      log.error(`Couldn't update workspace settings: ${errorText(error)}`);
    }
    this.changed.fire(state);

    const newLock = state.locked && (!previous.locked || previous.lockId !== state.lockId);
    const ended = !state.locked && previous.locked;
    if (newLock) {
      const running = runningBlocked(state.blocked, this.selfId);
      if (running.length > 0) {
        void this.offerRestart("lock", running.map((entry) => entry.name));
      }
    } else if (ended && previous.installedBlocked.length > 0) {
      void this.offerRestart("unlock", previous.installedBlocked.map((entry) => entry.name));
    }
  }

  private async offerRestart(kind: "lock" | "unlock", names: readonly string[]): Promise<void> {
    const mode = readConfig().restartExtensions;
    const list = joinNames(names);
    const verb = names.length === 1 ? "is" : "are";
    if (mode === "always") {
      log.info("Restarting extensions.");
      dialogs.flash(kind === "lock" ? `$(sync) Restarting extensions to stop ${list}` : `$(sync) Restarting extensions to turn ${list} back on`);
      setTimeout(() => void vscode.commands.executeCommand(RESTART_COMMAND), RESTART_DELAY_MS);
      return;
    }
    if (mode === "never") {
      void dialogs.info(
        kind === "lock"
          ? `AI tools are locked. ${list} ${verb} still running and will stop the next time VS Code starts.`
          : `AI tools are unlocked. ${list} will come back the next time VS Code starts.`,
      );
      return;
    }
    const message =
      kind === "lock" ? `AI tools are locked. ${list} ${verb} still running until extensions restart.` : `AI tools are unlocked. Restart extensions to turn ${list} back on.`;
    if ((await dialogs.info(message, RESTART_LABEL)) === RESTART_LABEL) {
      await vscode.commands.executeCommand(RESTART_COMMAND);
    }
  }

  // --- Timed locks ----------------------------------------------------------

  private scheduleTimer(state: LockState): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!state.locked || state.until === null) {
      return;
    }
    const wait = Math.max(0, state.until - Date.now()) + Math.floor(Math.random() * TIMER_JITTER_MS);
    const lockId = state.lockId;
    this.timer = setTimeout(() => void this.timerFired(lockId), Math.min(wait, MAX_TIMEOUT_MS));
  }

  private async timerFired(lockId: string): Promise<void> {
    this.timer = undefined;
    const state = await this.store.read();
    if (!state.locked || state.lockId !== lockId || state.until === null) {
      await this.refresh();
    } else if (state.until > Date.now()) {
      this.scheduleTimer(state);
    } else {
      await this.unlock({ force: true, reason: "timer" });
    }
  }

  // --- Keeping the lock in place --------------------------------------------

  private onConfigurationChange(event: vscode.ConfigurationChangeEvent): void {
    if (event.affectsConfiguration(SECTION)) {
      this.statusBar.update(this.state, this.summary(this.state));
      if (this.ready && !this.state.locked && event.affectsConfiguration(`${SECTION}.lockWhenOpened`) && readConfig().lockWhenOpened) {
        void this.lock({ reason: "workspace" });
      }
    }
    if (!this.state.locked) {
      return;
    }
    const keys = [...this.state.settings.map((change) => change.key), ALLOWED_EXTENSIONS_SETTING];
    if (keys.some((key) => event.affectsConfiguration(key))) {
      this.scheduleEnforce();
    }
  }

  private scheduleEnforce(): void {
    if (this.enforceTimer !== undefined) {
      clearTimeout(this.enforceTimer);
    }
    this.enforceTimer = setTimeout(() => {
      this.enforceTimer = undefined;
      void this.exclusive(() => this.store.whileBusy(() => this.enforce())).catch((error) => log.error(`Couldn't keep the lock in place: ${errorText(error)}`));
    }, ENFORCE_DELAY_MS + Math.floor(Math.random() * ENFORCE_JITTER_MS));
  }

  /** Switches back anything changed during the lock. */
  private async enforce(): Promise<void> {
    const state = await this.store.read();
    if (!state.locked || state.restorePending) {
      await this.catchUp(state);
      return;
    }
    if (needsLockResume(state)) {
      // The window that was locking has stopped; finish its lock.
      log.warn("A lock didn't finish, so AI LockDown is finishing it now.");
      await this.completeLock(state, this.state, true);
      return;
    }
    const { normal, restart } = splitRestart(state.settings);
    const switched = await enforceUserSettings(normal);
    let next = state;
    if (state.allowList !== null) {
      const merged = mergeBlocks(state.allowList, readAllowList(), state.blocked.map((entry) => entry.id));
      if (merged.changed) {
        try {
          await writeAllowList(merged.value);
          next = this.stamp({ ...next, allowList: merged.change });
          switched.push(ALLOWED_EXTENSIONS_SETTING);
        } catch (error) {
          log.warn(`Couldn't put AI LockDown's entries back in extensions.allowed: ${errorText(error)}`);
        }
      }
    }
    if (next !== state) {
      await this.store.write(next);
    }
    if (sameVersion(next, this.state)) {
      await this.applyWorkspaceOverrides(next);
    } else {
      await this.applyLocal(next, this.state);
    }
    // Settings that make VS Code restart its extension host go last.
    switched.push(...(await enforceUserSettings(restart)));
    if (switched.length > 0) {
      log.info(`Switched back while locked: ${switched.join(", ")}.`);
      const now = Date.now();
      if (now - this.lastEnforceNotice > ENFORCE_NOTICE_COOLDOWN_MS) {
        this.lastEnforceNotice = now;
        void dialogs.info("AI tools are locked, so AI LockDown switched that setting back. Unlock first to change it.", "Unlock").then((choice) => {
          if (choice === "Unlock") {
            void this.unlock();
          }
        });
      }
    }
  }

  /** Blocks AI extensions installed during a lock. */
  private async onExtensionsChange(): Promise<void> {
    if (!this.ready || !this.state.locked) {
      return;
    }
    await this.exclusive(() =>
      this.store.whileBusy(async () => {
        const state = await this.store.read();
        if (!state.locked || state.restorePending || state.allowList === null) {
          return;
        }
        const config = readConfig();
        const found = computeBlocked([], installedExtensions(this.selfId), {
          detect: config.detectAIExtensions,
          extra: [],
          allowed: config.allowedExtensions,
          selfId: this.selfId,
        }).filter((entry) => !state.blocked.some((existing) => ruleCovers(existing.id, entry.id)));
        if (found.length > 0) {
          await this.addToLock(state, found);
        }
      }),
    ).catch((error) => log.error(`Couldn't check new extensions: ${errorText(error)}`));
  }

  // --- Workspace settings ---------------------------------------------------

  private hasWorkspace(): boolean {
    return vscode.workspace.workspaceFolders !== undefined || vscode.workspace.workspaceFile !== undefined;
  }

  /** A name for this window's workspace (its record file is named after it). */
  private currentWorkspaceKey(): string {
    return workspaceKey(
      vscode.workspace.workspaceFile?.toString(),
      (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.toString()),
    );
  }

  /** Changes workspace settings that would switch a locked feature back on. */
  private async applyWorkspaceOverrides(state: LockState): Promise<void> {
    if (!this.hasWorkspace()) {
      return;
    }
    const key = this.currentWorkspaceKey();
    let record = await this.store.readWorkspaceRecord(key);
    if (record !== undefined && record.lockId !== state.lockId) {
      // Left over from an earlier lock: put it back first.
      await restoreValues(record.changes, Workspace);
      await this.store.writeWorkspaceRecord(key, undefined);
      record = undefined;
    }
    const existing = record?.changes ?? [];
    const fresh = planWorkspaceOverrides(state.settings, existing);
    if (fresh.length === 0 && existing.length === 0) {
      return;
    }
    let changes = [...existing, ...fresh];
    if (fresh.length > 0) {
      await this.store.writeWorkspaceRecord(key, { lockId: state.lockId, changes });
    }
    const failed = await writeLocked(changes, Workspace);
    if (failed.length > 0) {
      changes = changes.filter((change) => !failed.some((item) => item.key === change.key));
      await this.store.writeWorkspaceRecord(key, { lockId: state.lockId, changes });
    }
  }

  private async restoreWorkspaceOverrides(): Promise<void> {
    const key = this.currentWorkspaceKey();
    const record = await this.store.readWorkspaceRecord(key);
    if (record === undefined) {
      return;
    }
    if (this.hasWorkspace()) {
      await restoreValues(record.changes, Workspace);
    }
    await this.store.writeWorkspaceRecord(key, undefined);
  }

  // --- Reports --------------------------------------------------------------

  /** One or two sentences on what the lock does (or would do), for the status bar tooltip. */
  summary(state: LockState): string {
    const parts: string[] = [];
    if (state.locked) {
      const groups = new Set(state.settings.map((change) => catalogSetting(change.key)?.group));
      if (groups.has("builtIn")) {
        parts.push("VS Code's built-in AI is off");
      }
      if (groups.has("inline")) {
        parts.push("inline suggestions are off");
      }
      if (groups.has("extension")) {
        parts.push("AI extension switches are off");
      }
      if (state.allowList !== null) {
        const count = state.installedBlocked.length;
        parts.push(count === 0 ? "AI extensions can't be installed or run" : `${plural(count, "installed AI extension")} ${count === 1 ? "is" : "are"} blocked`);
      }
      if (state.blockTerminal) {
        parts.push("AI terminal tools are stopped");
      }
      if (parts.length === 0) {
        return "Nothing is switched off: every part of the lock is turned off in AI LockDown's settings.";
      }
      const text = joinNames(parts);
      return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
    }
    const report = this.report();
    if (report.settings.some((item) => catalogSetting(item.key)?.group === "builtIn")) {
      parts.push("VS Code's built-in AI");
    }
    if (report.settings.some((item) => catalogSetting(item.key)?.group === "inline")) {
      parts.push("inline suggestions");
    }
    const willBlock = report.extensions.filter((item) => item.status === "willBlock").length;
    if (willBlock > 0) {
      parts.push(plural(willBlock, "installed AI extension"));
    }
    if (report.terminalActive) {
      parts.push("AI terminal tools");
    }
    return parts.length === 0 ? "Every part of the lock is turned off in AI LockDown's settings." : `Locking turns off ${joinNames(parts)}.`;
  }

  /** What's locked (or would be), for "Show What's Locked". */
  report(): StatusReport {
    const config = readConfig();
    const state = this.state;
    const installed = installedExtensions(this.selfId);
    const keys = state.locked ? state.settings.map((change) => change.key) : settingsToLock(config).map((item) => item.key).filter(isKnownSetting);
    const settings = keys.map((key) => ({ key, label: catalogSetting(key)?.label ?? key }));
    const options = { detect: config.detectAIExtensions, extra: config.extraExtensions, allowed: config.allowedExtensions, selfId: this.selfId };
    const extensions: StatusReport["extensions"] = [];
    if (state.locked) {
      for (const entry of state.installedBlocked) {
        extensions.push({ ...entry, status: "blocked", why: coveringRule(state.blocked, entry.id)?.why });
      }
    } else if (config.blockExtensions) {
      const plan = computeBlocked(AI_EXTENSIONS, installed, options);
      for (const entry of installedBlockedBy(plan, installed)) {
        extensions.push({ ...entry, status: "willBlock", why: coveringRule(plan, entry.id)?.why });
      }
    }
    const withoutExceptions = computeBlocked(AI_EXTENSIONS, installed, { ...options, allowed: [] });
    for (const entry of installedBlockedBy(withoutExceptions, installed)) {
      if (!extensions.some((item) => item.id === entry.id) && anyRuleCovers(config.allowedExtensions, entry.id)) {
        extensions.push({ ...entry, status: "allowed" });
      }
    }
    const notInstalled = AI_EXTENSIONS.filter(
      (entry) => !installed.some((extension) => ruleCovers(entry.id, extension.id)) && !extensions.some((item) => ruleCovers(entry.id, item.id)),
    ).map((entry) => ({ id: entry.id, name: entry.name }));
    return {
      locked: state.locked,
      state,
      settings,
      extensions,
      notInstalled,
      terminalCount: terminalCommandCount(state.locked ? state.extraCommands : config.extraTerminalCommands),
      terminalActive: state.locked ? state.blockTerminal : config.blockTerminalTools,
    };
  }

  dispose(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    if (this.enforceTimer !== undefined) {
      clearTimeout(this.enforceTimer);
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
