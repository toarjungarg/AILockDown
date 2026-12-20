// The lock's saved state. It lives in a small JSON file in the extension's
// storage folder, shared by every VS Code window, so all windows agree on
// whether AI tools are locked, and an unlock can always put back exactly
// what was there before, even after VS Code restarts.

import type { AllowListChange } from "./allowList";
import { isPlainObject } from "./equal";
import type { SettingChange } from "./settingsPlan";

export const STATE_VERSION = 1;

export type LockReason = "manual" | "timed" | "workspace";

/** An extension AI LockDown blocks while locked. */
export interface BlockedExtension {
  /** Extension ID ("publisher.name") or a whole publisher ("publisher"), lowercase. */
  id: string;
  /** Name to show people. */
  name: string;
  /** Why it's blocked: on AI LockDown's list, spotted as an AI tool, or added by the user. */
  why: "list" | "detected" | "extra";
}

export interface LockState {
  version: number;
  locked: boolean;
  /** A new random ID for every lock. */
  lockId: string;
  /** When the lock started (milliseconds since 1970). */
  lockedAt: number;
  /** When a timed lock ends, or null for "until unlocked". */
  until: number | null;
  /** The aiLockdown.allowEarlyUnlock value at the moment of locking. */
  allowEarlyUnlock: boolean;
  reason: LockReason;
  /** User settings AI LockDown changed. */
  settings: SettingChange[];
  /** What AI LockDown changed in "extensions.allowed", or null. */
  allowList: AllowListChange | null;
  /** Extensions blocked while locked. */
  blocked: BlockedExtension[];
  /** Installed extensions that were blocked (they need a restart to come back after unlocking). */
  installedBlocked: { id: string; name: string }[];
  /** Whether AI terminal tools are stopped in this lock. */
  blockTerminal: boolean;
  /** Extra terminal commands from aiLockdown.extraTerminalCommands, as they were at locking. */
  extraCommands: string[];
  /** True while an unlock is putting settings back (or if it was cut off). */
  restorePending: boolean;
  /**
   * True while a lock is still being applied (or if it was cut off, for example
   * because VS Code restarted its extension host). The next start finishes it.
   * Older state files don't have this field and read as false.
   */
  lockPending: boolean;
  /** When this file was last written, and by which VS Code window. */
  updatedAt: number;
  updatedBy: string;
}

/** The state when nothing is locked. */
export function unlockedState(): LockState {
  return {
    version: STATE_VERSION,
    locked: false,
    lockId: "",
    lockedAt: 0,
    until: null,
    allowEarlyUnlock: true,
    reason: "manual",
    settings: [],
    allowList: null,
    blocked: [],
    installedBlocked: [],
    blockTerminal: false,
    extraCommands: [],
    restorePending: false,
    lockPending: false,
    updatedAt: 0,
    updatedBy: "",
  };
}

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function isSettingChange(value: unknown): value is SettingChange {
  return isPlainObject(value) && isString(value.key) && typeof value.had === "boolean" && "locked" in value;
}

function isAllowListChange(value: unknown): value is AllowListChange {
  return (
    isPlainObject(value) &&
    typeof value.had === "boolean" &&
    isPlainObject(value.written) &&
    Array.isArray(value.added) &&
    value.added.every(isString) &&
    typeof value.addedWildcard === "boolean"
  );
}

function isBlocked(value: unknown): value is BlockedExtension {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.name) &&
    (value.why === "list" || value.why === "detected" || value.why === "extra")
  );
}

/** Reads the saved state. Returns undefined if the text isn't a valid state. */
export function parseState(text: string): LockState | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isPlainObject(data) || data.version !== STATE_VERSION) {
    return undefined;
  }
  if (data.lockPending === undefined) {
    data.lockPending = false;
  }
  const valid =
    typeof data.lockPending === "boolean" &&
    typeof data.locked === "boolean" &&
    isString(data.lockId) &&
    isNumber(data.lockedAt) &&
    (data.until === null || isNumber(data.until)) &&
    typeof data.allowEarlyUnlock === "boolean" &&
    (data.reason === "manual" || data.reason === "timed" || data.reason === "workspace") &&
    Array.isArray(data.settings) &&
    data.settings.every(isSettingChange) &&
    (data.allowList === null || isAllowListChange(data.allowList)) &&
    Array.isArray(data.blocked) &&
    data.blocked.every(isBlocked) &&
    Array.isArray(data.installedBlocked) &&
    data.installedBlocked.every((item) => isPlainObject(item) && isString(item.id) && isString(item.name)) &&
    typeof data.blockTerminal === "boolean" &&
    Array.isArray(data.extraCommands) &&
    data.extraCommands.every(isString) &&
    typeof data.restorePending === "boolean" &&
    isNumber(data.updatedAt) &&
    isString(data.updatedBy);
  return valid ? (data as unknown as LockState) : undefined;
}

/** The state as text for the state file. */
export function serializeState(state: LockState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

/** True when a lock was started but not finished, so the next start should finish it. */
export function needsLockResume(state: LockState): boolean {
  return state.locked && state.lockPending && !state.restorePending;
}

/** True when two saved states describe the same moment (nothing new to react to). */
export function sameVersion(a: LockState, b: LockState): boolean {
  return a.updatedAt === b.updatedAt && a.updatedBy === b.updatedBy && a.lockId === b.lockId && a.locked === b.locked;
}

/** A random ID for a new lock. */
export function newLockId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
