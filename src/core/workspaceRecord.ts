// What AI LockDown changed in one workspace's own settings during a lock, so
// unlocking can put it back. It is saved as a small file in the extension's
// storage folder (see src/lockdown/stateStore.ts), not in VS Code's
// "workspace state": that storage is only written out now and then, so a
// restart or crash could lose it and leave the workspace settings changed.
// Pure functions only.

import * as crypto from "node:crypto";
import { isPlainObject } from "./equal";
import type { SettingChange } from "./settingsPlan";

/** Workspace settings changed in one workspace for one lock. */
export interface WorkspaceRecord {
  lockId: string;
  changes: SettingChange[];
}

/** How many characters of the workspace's fingerprint go into its file name. */
const FILE_NAME_HASH_LENGTH = 24;

/**
 * A stable name for a workspace: its .code-workspace file if it has one,
 * otherwise its folders.
 */
export function workspaceKey(workspaceFile: string | undefined, folders: readonly string[]): string {
  return workspaceFile !== undefined ? `file:${workspaceFile}` : `folders:${[...folders].sort().join("\n")}`;
}

/** The name of the file that holds one workspace's record. */
export function workspaceRecordFileName(key: string): string {
  return `workspace-${crypto.createHash("sha256").update(key).digest("hex").slice(0, FILE_NAME_HASH_LENGTH)}.json`;
}

function isSettingChange(value: unknown): value is SettingChange {
  return isPlainObject(value) && typeof value.key === "string" && typeof value.had === "boolean" && "locked" in value;
}

/** Reads a saved record. Returns undefined if the text isn't a valid record. */
export function parseWorkspaceRecord(text: string): WorkspaceRecord | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isPlainObject(data) || typeof data.lockId !== "string" || !Array.isArray(data.changes) || !data.changes.every(isSettingChange)) {
    return undefined;
  }
  return { lockId: data.lockId, changes: data.changes };
}

export function serializeWorkspaceRecord(record: WorkspaceRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}
