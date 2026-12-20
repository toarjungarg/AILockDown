// Changes VS Code settings for the lock and puts them back afterwards.
// User settings hold the lock. If a workspace's own settings would switch an
// AI feature back on, that workspace value is changed too (and put back).

import * as vscode from "vscode";
import { AI_SETTINGS, type CatalogSetting, RESTART_SETTING_KEYS } from "../catalog/aiTools";
import { deepEqual } from "../core/equal";
import { type SettingChange, drifted, planSetting, restartLast, restoreDecision, splitRestartSettings } from "../core/settingsPlan";
import { errorText, log } from "../log";
import type { LockdownConfig } from "./config";

/** How many times a locked value is written if it keeps not sticking. */
const MAX_WRITE_PASSES = 3;

const Target = vscode.ConfigurationTarget;
type SettingsLevel = vscode.ConfigurationTarget.Global | vscode.ConfigurationTarget.Workspace;

function settings(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration();
}

/** The value set at one level (user or workspace settings), or undefined. */
export function valueAt(key: string, level: SettingsLevel): unknown {
  const inspected = settings().inspect(key);
  return level === Target.Global ? inspected?.globalValue : inspected?.workspaceValue;
}

/** True when the setting exists in this VS Code (built in, or from an installed extension). */
export function isKnownSetting(key: string): boolean {
  return settings().inspect(key)?.defaultValue !== undefined;
}

/** The catalog settings to change, given AI LockDown's settings. */
export function settingsToLock(config: LockdownConfig): CatalogSetting[] {
  return AI_SETTINGS.filter(
    (item) =>
      (item.group === "builtIn" && config.blockBuiltInAI) ||
      (item.group === "inline" && config.blockInlineSuggestions) ||
      (item.group === "extension" && !config.blockExtensions),
  );
}

/** The changes split into ordinary ones and ones that make VS Code restart its extension host (write those last). */
export function splitRestart(changes: readonly SettingChange[]): { normal: SettingChange[]; restart: SettingChange[] } {
  return splitRestartSettings(changes, RESTART_SETTING_KEYS);
}

export function catalogSetting(key: string): CatalogSetting | undefined {
  return AI_SETTINGS.find((item) => item.key === key);
}

/** Records the user-level values before locking (only settings that exist here). */
export function planUserSettings(items: readonly CatalogSetting[]): SettingChange[] {
  return items.filter((item) => isKnownSetting(item.key)).map((item) => planSetting(item.key, item.value, valueAt(item.key, Target.Global)));
}

/**
 * Workspace values that would switch a locked feature back on, as changes to
 * make (skipping keys already in `existing`).
 */
export function planWorkspaceOverrides(locked: readonly SettingChange[], existing: readonly SettingChange[]): SettingChange[] {
  if (vscode.workspace.workspaceFolders === undefined && vscode.workspace.workspaceFile === undefined) {
    return [];
  }
  const result: SettingChange[] = [];
  for (const change of locked) {
    if (catalogSetting(change.key)?.workspace !== true || existing.some((item) => item.key === change.key)) {
      continue;
    }
    const current = valueAt(change.key, Target.Workspace);
    if (current !== undefined && !deepEqual(current, change.locked)) {
      result.push(planSetting(change.key, change.locked, current));
    }
  }
  return result;
}

/**
 * Writes the locked values that aren't there yet. Returns the keys that couldn't be written.
 * VS Code can drop a settings write that lands while it is still reloading the
 * file after an earlier change, so after each pass the values are checked and
 * any that didn't stick are written again.
 */
export async function writeLocked(changes: readonly SettingChange[], level: SettingsLevel): Promise<{ key: string; error: string }[]> {
  const failed: { key: string; error: string }[] = [];
  for (let pass = 1; pass <= MAX_WRITE_PASSES; pass++) {
    const pending = restartLast(
      changes.filter((change) => !failed.some((item) => item.key === change.key) && drifted(change, valueAt(change.key, level))),
      RESTART_SETTING_KEYS,
    );
    if (pending.length === 0) {
      break;
    }
    if (pass > 1) {
      log.info(`${pending.map((change) => change.key).join(", ")} didn't stick in ${levelName(level)}, so it is written again.`);
    }
    for (const change of pending) {
      try {
        await settings().update(change.key, change.locked, level);
        log.info(`Set ${change.key} to ${JSON.stringify(change.locked)} in ${levelName(level)}.`);
      } catch (error) {
        failed.push({ key: change.key, error: errorText(error) });
        log.warn(`Couldn't set ${change.key}: ${errorText(error)}`);
      }
    }
  }
  return failed;
}

/**
 * Puts back the values from before the lock. A setting someone changed during
 * the lock keeps its newer value ("kept").
 */
export async function restoreValues(
  changes: readonly SettingChange[],
  level: SettingsLevel,
): Promise<{ restored: string[]; kept: string[]; failed: string[] }> {
  const result = { restored: [] as string[], kept: [] as string[], failed: [] as string[] };
  for (const change of restartLast(changes, RESTART_SETTING_KEYS)) {
    const current = valueAt(change.key, level);
    const decision = restoreDecision(change, current);
    if (decision.action === "skip" && deepEqual(current, change.had ? change.previous : undefined)) {
      // Already back as it was (an unlock that was cut off got this far, or the lock never reached it).
      result.restored.push(change.key);
      log.info(`${change.key} is already back as it was in ${levelName(level)}.`);
      continue;
    }
    if (decision.action === "skip") {
      result.kept.push(change.key);
      log.info(`Left ${change.key} as it is in ${levelName(level)}: it was changed during the lock.`);
      continue;
    }
    try {
      // Written again if the value didn't stick (see writeLocked).
      for (let pass = 1; pass <= MAX_WRITE_PASSES; pass++) {
        await settings().update(change.key, decision.value, level);
        if (deepEqual(valueAt(change.key, level), decision.value)) {
          break;
        }
      }
      result.restored.push(change.key);
      log.info(
        decision.value === undefined
          ? `Removed ${change.key} from ${levelName(level)} (it wasn't set before the lock).`
          : `Put ${change.key} back to ${JSON.stringify(decision.value)} in ${levelName(level)}.`,
      );
    } catch (error) {
      result.failed.push(change.key);
      log.warn(`Couldn't put back ${change.key}: ${errorText(error)}`);
    }
  }
  return result;
}

/** Switches back any user-level setting changed during the lock. Returns the keys switched back. */
export async function enforceUserSettings(changes: readonly SettingChange[]): Promise<string[]> {
  const before = changes.filter((change) => drifted(change, valueAt(change.key, Target.Global))).map((change) => change.key);
  const failed = await writeLocked(changes, Target.Global);
  return before.filter((key) => !failed.some((item) => item.key === key));
}

function levelName(level: SettingsLevel): string {
  return level === Target.Global ? "user settings" : "workspace settings";
}
