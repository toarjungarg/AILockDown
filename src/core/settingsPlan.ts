// Records what AI LockDown changes in a settings file, so unlocking can put
// back exactly what was there before. Pure functions; reading and writing
// settings happens in src/lockdown/settingsLock.ts.

import { cloneJson, deepEqual } from "./equal";

/** One setting AI LockDown changed at one level (user or workspace settings). */
export interface SettingChange {
  key: string;
  /** The value AI LockDown wrote. */
  locked: unknown;
  /** The settings file had its own value for this key before the lock. */
  had: boolean;
  /** That value (only when `had`). */
  previous?: unknown;
}

/** Records a setting's value before the lock. `current` is the value at that level (undefined if unset). */
export function planSetting(key: string, locked: unknown, current: unknown): SettingChange {
  const change: SettingChange = { key, locked: cloneJson(locked), had: current !== undefined };
  if (change.had) {
    change.previous = cloneJson(current);
  }
  return change;
}

/**
 * What to do with one setting when unlocking. If it still holds the locked
 * value, the old value comes back (`value` undefined means remove the line).
 * If someone changed it since, their newer value stays ("skip").
 */
export function restoreDecision(
  change: SettingChange,
  current: unknown,
): { action: "restore"; value: unknown } | { action: "skip" } {
  if (!deepEqual(current, change.locked)) {
    return { action: "skip" };
  }
  return { action: "restore", value: change.had ? cloneJson(change.previous) : undefined };
}

/** True when a locked setting no longer holds its locked value. */
export function drifted(change: SettingChange, current: unknown): boolean {
  return !deepEqual(current, change.locked);
}

/**
 * Splits changes into ordinary ones and ones that make VS Code restart its
 * extension host. The second group has to be written after everything else,
 * because the restart stops AI LockDown partway through.
 */
export function splitRestartSettings<T extends { key: string }>(changes: readonly T[], restartKeys: readonly string[]): { normal: T[]; restart: T[] } {
  return {
    normal: changes.filter((change) => !restartKeys.includes(change.key)),
    restart: changes.filter((change) => restartKeys.includes(change.key)),
  };
}

/** The same changes, with the restart-causing ones moved to the end (other order kept). */
export function restartLast<T extends { key: string }>(changes: readonly T[], restartKeys: readonly string[]): T[] {
  const { normal, restart } = splitRestartSettings(changes, restartKeys);
  return [...normal, ...restart];
}
