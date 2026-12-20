// Commands that ask the person something first: lock for a set time, block or
// never block an extension, and lock whenever a workspace opens.

import * as vscode from "vscode";
import { AI_EXTENSIONS } from "./catalog/aiTools";
import { computeBlocked, installedBlockedBy } from "./core/blocking";
import { DURATION_CHOICES, MAX_LOCK_MINUTES, describeMinutes, endTime, parseMinutes } from "./core/duration";
import { normalizeId, ruleCovers, uniqueIds } from "./core/ids";
import { SECTION, readConfig } from "./lockdown/config";
import { type LockController, joinNames } from "./lockdown/controller";
import { installedExtensions } from "./lockdown/extensionLock";
import { dialogs } from "./ui/dialogs";
import { clockTime } from "./ui/statusBar";

const Global = vscode.ConfigurationTarget.Global;

/** "Lock AI Tools for a Set Time...". A number argument (minutes) skips the picker. */
export async function lockFor(controller: LockController, minutesArgument?: unknown): Promise<void> {
  if (typeof minutesArgument === "number" && Number.isFinite(minutesArgument) && minutesArgument > 0) {
    await controller.lock({ minutes: Math.min(minutesArgument, MAX_LOCK_MINUTES) });
    return;
  }
  interface Choice extends vscode.QuickPickItem {
    minutes: number | null | "custom";
  }
  const now = Date.now();
  const choices: Choice[] = [
    ...DURATION_CHOICES.map((minutes) => ({ label: `$(clock) ${describeMinutes(minutes)}`, description: `until ${clockTime(endTime(now, minutes))}`, minutes })),
    { label: "$(lock) Until I unlock", minutes: null },
    { label: "$(edit) Custom...", description: "type a length, like 45m or 1h30m", minutes: "custom" },
  ];
  const picked = await dialogs.pick(choices, {
    title: controller.locked ? "How long should AI tools stay locked?" : "Lock AI tools for...",
    placeHolder: "Pick a length",
  });
  if (picked === undefined) {
    return;
  }
  let minutes: number | null | "custom" | undefined = picked.minutes;
  if (minutes === "custom") {
    const typed = await dialogs.input({
      title: "Lock AI tools for...",
      prompt: "A length from 1 minute to 24 hours, like 45, 45m, 2h or 1h30m",
      validateInput: (text) => (parseMinutes(text) === undefined ? "Use a length like 45, 45m, 2h or 1h30m (up to 24 hours)." : undefined),
    });
    minutes = typed === undefined ? undefined : parseMinutes(typed);
    if (minutes === undefined) {
      return;
    }
  }
  await controller.lock({ minutes: minutes ?? null });
}

/** "Block Another Extension...": pick installed extensions to block while locked. */
export async function blockExtension(controller: LockController): Promise<void> {
  const config = readConfig();
  const installed = installedExtensions(controller.selfId).filter((extension) => !extension.builtin);
  const planned = computeBlocked(AI_EXTENSIONS, installed, {
    detect: config.detectAIExtensions,
    extra: config.extraExtensions,
    allowed: config.allowedExtensions,
    selfId: controller.selfId,
  });
  const already = controller.locked ? controller.current.blocked : [];
  const items = installed
    .filter((extension) => ![...planned, ...already].some((entry) => ruleCovers(entry.id, extension.id)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((extension) => ({ label: extension.name, description: extension.id, id: extension.id }));
  if (items.length === 0) {
    void dialogs.info("Every installed extension that can be blocked is already blocked when you lock.");
    return;
  }
  const picks = await dialogs.pickMany(items, { title: "Block extensions while AI tools are locked", placeHolder: "Pick the extensions to block" });
  if (picks === undefined || picks.length === 0) {
    return;
  }
  const ids = picks.map((pick) => normalizeId(pick.id));
  const settings = vscode.workspace.getConfiguration(SECTION);
  await settings.update("extraExtensions", uniqueIds([...config.extraExtensions, ...ids]), Global);
  if (config.allowedExtensions.some((entry) => ids.includes(normalizeId(entry)))) {
    await settings.update("allowedExtensions", config.allowedExtensions.filter((entry) => !ids.includes(normalizeId(entry))), Global);
  }
  const names = joinNames(picks.map((pick) => pick.label));
  if (controller.locked) {
    const now = await controller.blockMore(ids);
    void dialogs.info(now ? `${names} ${picks.length === 1 ? "is" : "are"} blocked now.` : `${names} will be blocked the next time you lock (with Block Extensions on).`);
  } else {
    dialogs.flash(`$(lock) ${names} will be blocked when you lock`);
  }
}

/** "Never Block an Extension...": pick extensions the lock should leave alone. */
export async function allowExtension(controller: LockController): Promise<void> {
  const config = readConfig();
  const installed = installedExtensions(controller.selfId).filter((extension) => !extension.builtin);
  const candidates = controller.locked
    ? controller.current.installedBlocked
    : installedBlockedBy(
        computeBlocked(AI_EXTENSIONS, installed, {
          detect: config.detectAIExtensions,
          extra: config.extraExtensions,
          allowed: config.allowedExtensions,
          selfId: controller.selfId,
        }),
        installed,
      );
  if (candidates.length === 0) {
    void dialogs.info("No installed extension is blocked when you lock, so there's nothing to allow.");
    return;
  }
  const picks = await dialogs.pickMany(
    candidates.map((entry) => ({ label: entry.name, description: entry.id, id: entry.id })),
    { title: "Never block these extensions", placeHolder: "Pick the extensions AI LockDown should leave alone" },
  );
  if (picks === undefined || picks.length === 0) {
    return;
  }
  const ids = picks.map((pick) => normalizeId(pick.id));
  const settings = vscode.workspace.getConfiguration(SECTION);
  await settings.update("allowedExtensions", uniqueIds([...config.allowedExtensions, ...ids]), Global);
  if (config.extraExtensions.some((entry) => ids.includes(normalizeId(entry)))) {
    await settings.update("extraExtensions", config.extraExtensions.filter((entry) => !ids.includes(normalizeId(entry))), Global);
  }
  const names = joinNames(picks.map((pick) => pick.label));
  void dialogs.info(controller.locked ? `Saved. ${names} won't be blocked from the next time you lock.` : `Saved. ${names} won't be blocked.`);
}

/** "Lock Whenever This Workspace Opens (On/Off)". */
export async function toggleWorkspaceAutoLock(): Promise<void> {
  if (vscode.workspace.workspaceFolders === undefined && vscode.workspace.workspaceFile === undefined) {
    void dialogs.info("Open a folder first: this setting is saved in the folder's own settings.");
    return;
  }
  if (!vscode.workspace.isTrusted) {
    // VS Code ignores a folder's AI LockDown settings until the folder is trusted (see "capabilities" in package.json).
    void dialogs.info("This folder isn't trusted, so VS Code ignores its AI LockDown settings. Trust the folder first, then run this command again.");
    return;
  }
  const settings = vscode.workspace.getConfiguration(SECTION);
  const isOn = settings.inspect<boolean>("lockWhenOpened")?.workspaceValue === true;
  await settings.update("lockWhenOpened", isOn ? undefined : true, vscode.ConfigurationTarget.Workspace);
  dialogs.flash(isOn ? "This workspace no longer locks AI tools when it opens" : "$(lock) This workspace now locks AI tools whenever it opens");
}
