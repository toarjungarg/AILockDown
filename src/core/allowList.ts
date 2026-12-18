// AI LockDown blocks extensions with VS Code's own "extensions.allowed" setting.
// It maps extension IDs or publishers to true (allowed) or false (blocked);
// "*": true allows everything that isn't listed. VS Code checks the extension's
// own ID first, then its publisher, then "*". Without "*": true, anything not
// listed is blocked, so AI LockDown always keeps "*": true when it adds it.
//
// These functions only work out values. Reading and writing the setting
// happens in src/lockdown/extensionLock.ts.

import { cloneJson, deepEqual, isPlainObject } from "./equal";
import { normalizeId, publisherOf } from "./ids";

export const ALLOWED_EXTENSIONS_SETTING = "extensions.allowed";

/** What AI LockDown changed in "extensions.allowed", so unlocking can undo exactly that. */
export interface AllowListChange {
  /** The user had their own value for the setting before the lock. */
  had: boolean;
  /** The user's own value before the lock (only when `had`). */
  previous?: unknown;
  /** The value AI LockDown wrote most recently. */
  written: Record<string, unknown>;
  /** Keys AI LockDown set to false. */
  added: string[];
  /** AI LockDown added "*": true so every other extension stays allowed. */
  addedWildcard: boolean;
}

/** A copy with every key lowercased (VS Code ignores capitals in these keys). */
function lowerKeys(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key.toLowerCase()] = cloneJson(entry);
  }
  return result;
}

/** Works out the value to write when locking, from the user's current value. */
export function planAllowList(current: unknown, block: readonly string[]): AllowListChange {
  const had = current !== undefined;
  const ownObject = isPlainObject(current);
  const written: Record<string, unknown> = ownObject ? lowerKeys(current) : { "*": true };
  const added: string[] = [];
  for (const id of block) {
    const key = normalizeId(id);
    if (key !== "" && key !== "*" && written[key] !== false) {
      written[key] = false;
      added.push(key);
    }
  }
  const change: AllowListChange = { had, written, added, addedWildcard: !ownObject };
  if (had) {
    change.previous = cloneJson(current);
  }
  return change;
}

/**
 * Makes sure every ID in `block` is blocked in the current value, for when the
 * user edits the setting during a lock or a new AI extension shows up.
 * Returns the updated record and the value to write (`changed` is false when
 * nothing needs writing).
 */
export function mergeBlocks(
  change: AllowListChange,
  current: unknown,
  block: readonly string[],
): { change: AllowListChange; value: Record<string, unknown>; changed: boolean } {
  const next = cloneJson(change);
  let changed = false;
  let value: Record<string, unknown>;
  if (isPlainObject(current)) {
    value = lowerKeys(current);
  } else {
    // The setting was removed: start again from "allow everything".
    value = { "*": true };
    if (!(isPlainObject(next.previous) && Object.prototype.hasOwnProperty.call(next.previous, "*"))) {
      next.addedWildcard = true;
    }
    changed = true;
  }
  if (next.addedWildcard && value["*"] !== true) {
    // Without "*": true every extension that isn't listed would be blocked.
    value["*"] = true;
    changed = true;
  }
  for (const id of block) {
    const key = normalizeId(id);
    if (key === "" || key === "*") {
      continue;
    }
    if (value[key] !== false) {
      value[key] = false;
      changed = true;
    }
    if (!next.added.includes(key)) {
      next.added.push(key);
    }
  }
  next.written = cloneJson(value);
  return { change: next, value, changed };
}

/**
 * Works out the value to write when unlocking. If the setting still holds
 * exactly what AI LockDown wrote, the user's own value comes back as it was
 * ("restore"). If the user changed it in the meantime, only AI LockDown's own
 * entries are taken out and the user's edits stay ("partial"). `value`
 * undefined means "remove the setting from settings.json".
 */
export function restoreAllowList(
  change: AllowListChange,
  current: unknown,
): { action: "restore" | "partial" | "skip"; value?: unknown } {
  if (deepEqual(current, change.written)) {
    return { action: "restore", value: change.had ? cloneJson(change.previous) : undefined };
  }
  if (!isPlainObject(current)) {
    return { action: "skip" };
  }
  const previous = isPlainObject(change.previous) ? lowerKeys(change.previous) : {};
  const value = lowerKeys(current);
  for (const key of change.added) {
    if (value[key] === false) {
      if (Object.prototype.hasOwnProperty.call(previous, key)) {
        value[key] = previous[key];
      } else {
        delete value[key];
      }
    }
  }
  if (change.addedWildcard && value["*"] === true && Object.keys(value).length === 1) {
    // Only AI LockDown's "*": true is left, so the user's own value comes back.
    return { action: "partial", value: change.had ? cloneJson(change.previous) : undefined };
  }
  return { action: "partial", value };
}

/** True when the value blocks the extension (the same order of checks VS Code uses). */
export function allowListBlocks(value: unknown, extensionId: string): boolean {
  if (!isPlainObject(value)) {
    return false;
  }
  const entries = lowerKeys(value);
  const keys = Object.keys(entries);
  if (keys.length === 1 && keys[0] === "*" && entries["*"] === true) {
    return false;
  }
  const id = normalizeId(extensionId);
  const own = entries[id];
  if (own !== undefined) {
    return own === false;
  }
  const publisher = entries[publisherOf(id)];
  if (publisher !== undefined) {
    return publisher === false;
  }
  return entries["*"] !== true;
}
