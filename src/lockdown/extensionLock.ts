// The VS Code side of blocking extensions: the installed extensions, and
// reading and writing the "extensions.allowed" setting (always in user
// settings, the only place VS Code reads it from).

import * as vscode from "vscode";
import { ALLOWED_EXTENSIONS_SETTING } from "../core/allowList";
import type { InstalledExtension } from "../core/blocking";
import { isPlainObject } from "../core/equal";
import { normalizeId, ruleCovers } from "../core/ids";
import type { BlockedExtension } from "../core/state";

/** Every extension loaded in this window, except AI LockDown itself. */
export function installedExtensions(selfId: string): InstalledExtension[] {
  const self = normalizeId(selfId);
  return vscode.extensions.all
    .filter((extension) => normalizeId(extension.id) !== self)
    .map((extension) => {
      const manifest: unknown = extension.packageJSON;
      const displayName = isPlainObject(manifest) && typeof manifest.displayName === "string" ? manifest.displayName : undefined;
      return {
        id: normalizeId(extension.id),
        name: displayName !== undefined && !displayName.startsWith("%") ? displayName : extension.id,
        builtin: isPlainObject(manifest) && manifest.isBuiltin === true,
        packageJSON: manifest,
      };
    });
}

/** Blocked extensions that are still running in this window (they stop when extensions restart). */
export function runningBlocked(blocked: readonly BlockedExtension[], selfId: string): { id: string; name: string }[] {
  return installedExtensions(selfId)
    .filter((extension) => !extension.builtin && blocked.some((entry) => ruleCovers(entry.id, extension.id)))
    .map((extension) => ({ id: extension.id, name: extension.name }));
}

/** The user's own "extensions.allowed" value, or undefined if they haven't set one. */
export function readAllowList(): unknown {
  return vscode.workspace.getConfiguration().inspect(ALLOWED_EXTENSIONS_SETTING)?.globalValue;
}

/** Writes "extensions.allowed" in user settings (undefined removes it). */
export async function writeAllowList(value: unknown): Promise<void> {
  await vscode.workspace.getConfiguration().update(ALLOWED_EXTENSIONS_SETTING, value, vscode.ConfigurationTarget.Global);
}

/** The value VS Code actually uses (an organization's policy can override the user's). */
export function effectiveAllowList(): unknown {
  return vscode.workspace.getConfiguration().get(ALLOWED_EXTENSIONS_SETTING);
}
