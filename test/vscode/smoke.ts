// A short check of the packaged extension (the unzipped .vsix, installed like
// any other extension). Run with `node scripts/test-vscode.mjs --packaged`.
// It can't share code with the source files: the installed copy has its own
// modules, so this file only talks to it through its public API and commands.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { AiLockdownApi } from "../../src/extension";
import { Recorder, check } from "./harness";

const EXTENSION_ID = "toarjungarg.ailockdown";
const EXPECTED_COMMAND_COUNT = 9;

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration();
const globalValue = (key: string): unknown => config().inspect(key)?.globalValue;
const workspaceValue = (key: string): unknown => config().inspect(key)?.workspaceValue;

/** The project folder: this file is compiled to <project>/out/test/vscode/smoke.js. */
function projectFolder(): string {
  return path.dirname(path.dirname(path.dirname(__dirname)));
}

export async function run(): Promise<void> {
  const rec = new Recorder("packaged", process.env.AILOCKDOWN_TEST_RESULTS);
  rec.save();
  let extension: vscode.Extension<AiLockdownApi> | undefined;
  let api: AiLockdownApi | undefined;

  await rec.step("the packaged extension is installed and runs from the extensions folder", async () => {
    extension = vscode.extensions.getExtension<AiLockdownApi>(EXTENSION_ID);
    check(extension !== undefined, `${EXTENSION_ID} was not found.`);
    const packagedFolder = path.join(projectFolder(), "workspace", "vscode-test", "pkg", "extensions");
    check(extension.extensionPath.startsWith(packagedFolder), `The extension runs from ${extension.extensionPath}, not from ${packagedFolder}.`);
    check(
      extension.extensionPath !== projectFolder() && !extension.extensionPath.startsWith(path.join(projectFolder(), "out")),
      "The extension runs from the source folder.",
    );
    api = await extension.activate();
    await api.ready;
    check(extension.isActive, "The extension did not activate.");
  });
  if (extension === undefined || api === undefined) {
    rec.finish();
    return;
  }
  const installed = extension;
  const exported = api;
  const barText = (): string => exported.statusBar.text;

  await rec.step("all commands from package.json are registered", async () => {
    const manifest = installed.packageJSON as { contributes?: { commands?: { command: string }[] } };
    const declared = (manifest.contributes?.commands ?? []).map((item) => item.command);
    check(declared.length === EXPECTED_COMMAND_COUNT, `package.json declares ${declared.length} commands, expected ${EXPECTED_COMMAND_COUNT}.`);
    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = declared.filter((id) => !registered.has(id));
    check(missing.length === 0, `Not registered: ${missing.join(", ")}.`);
  });

  await rec.step("the catalog of AI tools ships inside the package", () => {
    const file = path.join(installed.extensionPath, "out", "src", "catalog", "aiTools.js");
    check(fs.existsSync(file), `${file} is missing from the package.`);
    const report = exported.controller.report();
    const ids = report.notInstalled.map((item) => item.id);
    check(ids.includes("github.copilot") && ids.includes("tabnine"), `The report lists ${ids.length} catalog entries but not Copilot and Tabnine.`);
    check(report.settings.some((item) => item.key === "chat.disableAIFeatures"), "The report does not list the built-in AI setting.");
  });

  await rec.step("a quiet lock and unlock changes settings and puts them back", async () => {
    const before = {
      allowed: globalValue("extensions.allowed"),
      disable: globalValue("chat.disableAIFeatures"),
      inline: workspaceValue("editor.inlineSuggest.enabled"),
    };
    check(before.allowed === undefined && before.disable === undefined, "The profile starts with settings that this test would change.");
    try {
      const outcome = await exported.controller.lock({ quiet: true });
      check(outcome === "locked", `lock() returned "${outcome}".`);
      check(exported.controller.locked, "The controller is not locked.");
      check(globalValue("chat.disableAIFeatures") === true, "chat.disableAIFeatures was not turned on.");
      const allowed = globalValue("extensions.allowed") as Record<string, unknown> | undefined;
      check(allowed !== undefined && allowed["*"] === true && allowed["github.copilot"] === false, `extensions.allowed is ${JSON.stringify(allowed)}.`);
      check(barText() === "$(lock) AI locked", `Status bar text is "${barText()}".`);
      check(fs.existsSync(exported.guard.binFolder), "The terminal stand-ins were not written.");
      check(JSON.parse(fs.readFileSync(exported.store.file, "utf8")).locked === true, "The state file does not say locked.");
      if (before.inline !== undefined) {
        check(workspaceValue("editor.inlineSuggest.enabled") === false, "The workspace value was not switched off.");
      }
    } finally {
      const outcome = await exported.controller.unlock({ force: true, quiet: true });
      check(outcome === "unlocked", `unlock() returned "${outcome}".`);
    }
    check(!exported.controller.locked, "The controller is still locked.");
    check(globalValue("chat.disableAIFeatures") === undefined, "chat.disableAIFeatures was not removed.");
    check(globalValue("extensions.allowed") === undefined, "extensions.allowed was not removed.");
    check(workspaceValue("editor.inlineSuggest.enabled") === before.inline, "The workspace value was not put back.");
    check(!fs.existsSync(exported.guard.binFolder), "The stand-ins were not deleted.");
    check(barText() === "$(unlock) AI", `Status bar text is "${barText()}".`);
  });

  await rec.step("the commands lock and unlock", async () => {
    try {
      await vscode.commands.executeCommand("aiLockdown.lock");
      check(exported.controller.locked, "The lock command did not lock.");
    } finally {
      await vscode.commands.executeCommand("aiLockdown.unlock");
    }
    check(!exported.controller.locked, "The unlock command did not unlock.");
    check(globalValue("extensions.allowed") === undefined, "extensions.allowed was not removed.");
    check(globalValue("chat.disableAIFeatures") === undefined, "chat.disableAIFeatures was not removed.");
    check(workspaceValue("editor.inlineSuggest.enabled") === true, "The workspace value was not put back.");
  });

  rec.finish();
}
