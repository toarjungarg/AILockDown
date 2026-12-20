// Tests that run inside a real VS Code window, for the Workspace Trust protection (see
// scripts/test-vscode.mjs). The test folder's own .vscode/settings.json sets every AI
// LockDown setting to a value that differs from the default, with lockWhenOpened on.
//
//   "untrusted": Workspace Trust is on and the folder is not trusted. VS Code must ignore
//                every one of those values, and the folder must not lock anything.
//   "trusted":   the same folder with Workspace Trust off (a control). The values must now
//                count, and the folder locks AI tools by itself. Without this phase, a
//                folder whose settings file was simply broken would pass the first phase too.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { AI_SETTINGS } from "../../src/catalog/aiTools";
import { deepEqual } from "../../src/core/equal";
import type { AiLockdownApi } from "../../src/extension";
import { DialogStub } from "./dialogStub";
import { Recorder, check } from "./harness";

const EXTENSION_ID = "toarjungarg.ailockdown";

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration();

/** The test folder's own settings file (written by scripts/test-vscode.mjs). */
function folderSettingsFile(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  check(folder !== undefined, "No folder is open.");
  return path.join(folder.uri.fsPath, ".vscode", "settings.json");
}

/** What the test folder's own settings file says. */
function folderSettings(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(folderSettingsFile(), "utf8")) as Record<string, unknown>;
}

/** Every AI LockDown setting that package.json declares. */
function declaredSettings(extension: vscode.Extension<AiLockdownApi>): string[] {
  const manifest = extension.packageJSON as { contributes?: { configuration?: { properties?: Record<string, unknown> } } };
  return Object.keys(manifest.contributes?.configuration?.properties ?? {});
}

async function startExtension(): Promise<{ extension: vscode.Extension<AiLockdownApi>; api: AiLockdownApi }> {
  const extension = vscode.extensions.getExtension<AiLockdownApi>(EXTENSION_ID);
  check(extension !== undefined, `${EXTENSION_ID} is not installed in this VS Code.`);
  const api = await extension.activate();
  await api.ready;
  return { extension, api };
}

/** The folder's settings file sets every declared setting, each to something other than its default. */
function checkFolderIsHostile(extension: vscode.Extension<AiLockdownApi>): void {
  const file = folderSettings();
  const declared = declaredSettings(extension);
  check(declared.length > 0, "package.json declares no settings.");
  const missing = declared.filter((key) => !(key in file));
  check(missing.length === 0, `The test folder's settings file leaves out: ${missing.join(", ")}.`);
  for (const key of declared) {
    check(!deepEqual(file[key], config().inspect(key)?.defaultValue), `${key} is set to its default in the test folder, so it proves nothing.`);
  }
}

async function untrustedPhase(rec: Recorder): Promise<void> {
  let started: { extension: vscode.Extension<AiLockdownApi>; api: AiLockdownApi } | undefined;
  await rec.step("the folder is not trusted and the extension still runs", async () => {
    check(!vscode.workspace.isTrusted, "VS Code treats this folder as trusted, so this test proves nothing.");
    started = await startExtension();
    check(started.extension.isActive, "The extension did not start in a folder that isn't trusted.");
  });
  if (started === undefined) {
    return;
  }
  const { extension, api } = started;

  await rec.step("the folder's settings file sets every AI LockDown setting to a non-default value", () => checkFolderIsHostile(extension));

  await rec.step("VS Code ignores every value from the folder", () => {
    const file = folderSettings();
    for (const key of declaredSettings(extension)) {
      const inspected = config().inspect(key);
      check(inspected?.workspaceValue === undefined, `${key} still has the folder's value ${JSON.stringify(inspected?.workspaceValue)}.`);
      check(
        deepEqual(config().get(key), inspected?.defaultValue),
        `${key} is ${JSON.stringify(config().get(key))} but should be its default ${JSON.stringify(inspected?.defaultValue)} (the folder asked for ${JSON.stringify(file[key])}).`,
      );
    }
  });

  await rec.step("the folder did not lock anything", async () => {
    check(!api.controller.locked, "The controller locked by itself.");
    check(!(await api.store.read()).locked, "The saved state says locked.");
    const changed = AI_SETTINGS.filter((item) => config().inspect(item.key)?.globalValue !== undefined).map((item) => item.key);
    check(changed.length === 0, `Settings the lock changes were set: ${changed.join(", ")}.`);
    check(config().inspect("extensions.allowed")?.globalValue === undefined, "extensions.allowed was changed.");
    check(!fs.existsSync(api.guard.binFolder), "Terminal stand-ins were written.");
  });

  await rec.step("the auto-lock command in an untrusted folder says to trust it first and changes nothing", async () => {
    const stub = new DialogStub();
    stub.install();
    const before = fs.readFileSync(folderSettingsFile(), "utf8");
    await vscode.commands.executeCommand("aiLockdown.toggleWorkspaceAutoLock");
    check(stub.find("info", "isn't trusted").length === 1, `The command showed: ${JSON.stringify(stub.shown.map((item) => item.message))}.`);
    check(stub.find("flash", "").length === 0, "The command flashed a confirmation although nothing was turned on.");
    check(fs.readFileSync(folderSettingsFile(), "utf8") === before, "The folder's settings file was changed.");
  });
}

async function trustedPhase(rec: Recorder): Promise<void> {
  let started: { extension: vscode.Extension<AiLockdownApi>; api: AiLockdownApi } | undefined;
  await rec.step("the folder is trusted and the extension runs", async () => {
    check(vscode.workspace.isTrusted, "VS Code treats this folder as not trusted.");
    started = await startExtension();
    check(started.extension.isActive, "The extension did not start.");
  });
  if (started === undefined) {
    return;
  }
  const { extension, api } = started;

  await rec.step("the folder's settings file sets every AI LockDown setting to a non-default value", () => checkFolderIsHostile(extension));

  await rec.step("VS Code uses every value from the folder", () => {
    const file = folderSettings();
    for (const key of declaredSettings(extension)) {
      const value = config().inspect(key)?.workspaceValue;
      check(deepEqual(value, file[key]), `${key} is ${JSON.stringify(value)} but the folder says ${JSON.stringify(file[key])}.`);
    }
  });

  await rec.step("the folder locked AI tools by itself, and it unlocks again", async () => {
    check(api.controller.locked, "The folder's lockWhenOpened did not lock.");
    check((await api.store.read()).reason === "workspace", "The lock is not a workspace lock.");
    const outcome = await api.controller.unlock({ force: true, quiet: true });
    check(outcome === "unlocked", `unlock() returned "${outcome}".`);
    check(!api.controller.locked, "Still locked after unlocking.");
  });
}

export async function run(): Promise<void> {
  const phase = process.env.AILOCKDOWN_TEST_PHASE ?? "untrusted";
  const rec = new Recorder(phase, process.env.AILOCKDOWN_TEST_RESULTS);
  rec.save();
  if (phase === "untrusted") {
    await untrustedPhase(rec);
  } else if (phase === "trusted") {
    await trustedPhase(rec);
  } else {
    await rec.step(`phase "${phase}" is known`, () => check(false, "Unknown phase."));
  }
  rec.finish();
}
