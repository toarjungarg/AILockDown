// "AI LockDown: Show What's Locked": a list of everything the lock covers,
// with actions (lock, unlock, never block an extension, open settings).

import * as vscode from "vscode";
import { AI_COMMANDS } from "../catalog/aiTools";
import { formatRemaining } from "../core/duration";
import { normalizeId } from "../core/ids";
import type { LockController } from "../lockdown/controller";
import { SECTION, readConfig } from "../lockdown/config";
import { log } from "../log";
import { dialogs } from "./dialogs";
import { clockTime } from "./statusBar";

type Action = "lock" | "unlock" | "lockFor" | "extension" | "settings" | "log" | "none";

interface Item extends vscode.QuickPickItem {
  action: Action;
  extensionId?: string;
}

const separator = (label: string): Item => ({ label, kind: vscode.QuickPickItemKind.Separator, action: "none" });

const WHY_TEXT = {
  list: "on AI LockDown's list of AI tools",
  detected: "spotted as an AI tool",
  extra: "added by you",
} as const;

export async function showStatus(controller: LockController): Promise<void> {
  const report = controller.report();
  const state = report.state;
  const items: Item[] = [separator("Lock")];

  if (report.locked) {
    const timing = state.until === null ? "until you unlock" : `until ${clockTime(state.until)} (${formatRemaining(state.until - Date.now())} left)`;
    items.push({ label: "$(lock) AI tools are locked", description: timing, detail: "Select to unlock.", action: "unlock" });
    items.push({ label: "$(clock) Change how long it lasts...", action: "lockFor" });
  } else {
    items.push({ label: "$(unlock) AI tools are on", detail: "Select to lock them now.", action: "lock" });
    items.push({ label: "$(clock) Lock for a set time...", action: "lockFor" });
  }

  items.push(separator("VS Code settings"));
  if (report.settings.length === 0) {
    items.push({ label: "$(circle-large-outline) No VS Code settings are changed", detail: "Turned off in AI LockDown's settings.", action: "settings" });
  }
  for (const setting of report.settings) {
    items.push({
      label: `$(circle-slash) ${setting.label}`,
      description: report.locked ? "off while locked" : "turned off when you lock",
      detail: setting.key,
      action: "none",
    });
  }

  items.push(separator("Extensions"));
  const blocking = report.locked ? state.allowList !== null : readConfig().blockExtensions;
  if (!blocking) {
    items.push({ label: "$(circle-large-outline) Extensions aren't blocked", detail: "Block AI Extensions is off in AI LockDown's settings.", action: "settings" });
  }
  for (const extension of report.extensions) {
    const status =
      extension.status === "blocked" ? "Blocked" : extension.status === "willBlock" ? "Blocked when you lock" : "Never blocked (your exception)";
    items.push({
      label: `$(extensions) ${extension.name}`,
      description: extension.id,
      detail: extension.why !== undefined ? `${status}: ${WHY_TEXT[extension.why]}.` : `${status}.`,
      action: "extension",
      extensionId: extension.id,
    });
  }
  if (blocking && report.notInstalled.length > 0) {
    items.push({
      label: `$(info) ${report.notInstalled.length} more AI extensions are blocked if they get installed`,
      detail: report.notInstalled.map((entry) => entry.name).join(", "),
      action: "none",
    });
  }

  items.push(separator("Terminal"));
  items.push({
    label: `$(terminal) ${report.terminalCount} AI command line tools`,
    description: report.terminalActive ? (report.locked ? "stopped while locked" : "stopped when you lock") : "not stopped (turned off in settings)",
    detail: AI_COMMANDS.map((entry) => (entry.subcommands === undefined ? entry.command : `${entry.command} ${entry.subcommands.join("/")}`)).join(", "),
    action: "none",
  });

  items.push(separator("More"));
  items.push({ label: "$(gear) AI LockDown settings", action: "settings" });
  items.push({ label: "$(output) Show the log", detail: "Everything AI LockDown changed, and when.", action: "log" });

  const picked = await dialogs.pick(items, { title: "AI LockDown", placeHolder: "What AI LockDown locks", matchOnDescription: true, matchOnDetail: true });
  switch (picked?.action) {
    case "lock":
      await controller.lock();
      break;
    case "unlock":
      await controller.unlock();
      break;
    case "lockFor":
      await vscode.commands.executeCommand("aiLockdown.lockFor");
      break;
    case "settings":
      await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${controller.selfId}`);
      break;
    case "log":
      log.show();
      break;
    case "extension":
      if (picked.extensionId !== undefined) {
        await extensionActions(controller, picked.extensionId, picked.label.replace(/^\$\([^)]*\)\s*/, ""));
      }
      break;
    default:
      break;
  }
}

async function extensionActions(controller: LockController, id: string, name: string): Promise<void> {
  const allowed = readConfig().allowedExtensions.map(normalizeId).includes(normalizeId(id));
  const choices: Item[] = [
    allowed
      ? { label: "$(lock) Block it again when locked", detail: "Takes it off your list of exceptions.", action: "none" }
      : { label: "$(pass) Never block this extension", detail: controller.locked ? "Takes effect the next time you lock." : undefined, action: "none" },
    { label: "$(extensions) Show it in the Extensions view", action: "extension" },
  ];
  const picked = await dialogs.pick(choices, { title: name });
  if (picked === undefined) {
    return;
  }
  if (picked.action === "extension") {
    await vscode.commands.executeCommand("extension.open", id);
    return;
  }
  const config = vscode.workspace.getConfiguration(SECTION);
  const current = readConfig().allowedExtensions;
  const next = allowed ? current.filter((entry) => normalizeId(entry) !== normalizeId(id)) : [...current, normalizeId(id)];
  await config.update("allowedExtensions", next, vscode.ConfigurationTarget.Global);
  dialogs.flash(allowed ? `$(lock) ${name} will be blocked when you lock` : `$(pass) ${name} won't be blocked`);
}
