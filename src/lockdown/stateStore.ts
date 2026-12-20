// Saves and loads the lock state (see src/core/state.ts) in the extension's
// storage folder. Every VS Code window reads the same file and checks it
// about once a second, so locking in one window locks all of them.
// A copy also goes into VS Code's own storage, in case the file is damaged.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { errorText, log } from "../log";
import { type LockState, parseState, serializeState, unlockedState } from "../core/state";
import { type WorkspaceRecord, parseWorkspaceRecord, serializeWorkspaceRecord, workspaceRecordFileName } from "../core/workspaceRecord";

/** How often each window checks the shared state file, in milliseconds. */
const WATCH_INTERVAL_MS = 1000;
/** How long to wait for another window to finish locking or unlocking. */
const BUSY_WAIT_MS = 15_000;
/** A "busy" sign older than this was left by a window that stopped mid-way, so it's ignored. */
const BUSY_STALE_MS = 10_000;
/** The file inside the "busy" sign that holds the process ID of the window holding it. */
const BUSY_OWNER_FILE = "owner";
const BACKUP_KEY = "aiLockdown.stateBackup";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * True when the process that made the "busy" sign has stopped. This happens
 * when VS Code restarts its extension host mid-lock, and lets the restarted
 * window go ahead at once instead of waiting BUSY_STALE_MS.
 */
function ownerStopped(sign: string): boolean {
  let pid: number;
  try {
    pid = Number.parseInt(fs.readFileSync(path.join(sign, BUSY_OWNER_FILE), "utf8"), 10);
  } catch {
    return false; // no owner noted (yet), so go by the sign's age
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
    return false;
  }
  try {
    process.kill(pid, 0); // sends nothing, only checks the process exists
    return false;
  } catch (error) {
    return (error as { code?: string }).code === "ESRCH";
  }
}

export class StateStore {
  readonly file: string;

  constructor(
    private readonly folder: string,
    private readonly memento: vscode.Memento,
  ) {
    this.file = path.join(folder, "state.json");
  }

  async read(): Promise<LockState> {
    try {
      const state = parseState(await fs.promises.readFile(this.file, "utf8"));
      if (state !== undefined) {
        return state;
      }
      log.warn("The state file couldn't be read, so the backup copy is used.");
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") {
        log.warn(`Couldn't read the state file: ${errorText(error)}`);
      }
    }
    const backup = this.memento.get<string>(BACKUP_KEY);
    return (backup !== undefined ? parseState(backup) : undefined) ?? unlockedState();
  }

  /** Writes the whole file at once (a temporary file renamed over it), so readers never see half of it. */
  async write(state: LockState): Promise<void> {
    const text = serializeState(state);
    await fs.promises.mkdir(this.folder, { recursive: true });
    const temporary = `${this.file}.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.promises.writeFile(temporary, text);
    await fs.promises.rename(temporary, this.file);
    await this.memento.update(BACKUP_KEY, text);
  }

  /** What a lock changed in one workspace's own settings (saved as a file, so a restart can't lose it). */
  async readWorkspaceRecord(key: string): Promise<WorkspaceRecord | undefined> {
    try {
      const record = parseWorkspaceRecord(await fs.promises.readFile(path.join(this.folder, workspaceRecordFileName(key)), "utf8"));
      if (record === undefined) {
        log.warn("A saved workspace record couldn't be read.");
      }
      return record;
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") {
        log.warn(`Couldn't read the workspace record: ${errorText(error)}`);
      }
      return undefined;
    }
  }

  /** Saves the record for a workspace, or deletes it when `record` is undefined. */
  async writeWorkspaceRecord(key: string, record: WorkspaceRecord | undefined): Promise<void> {
    const file = path.join(this.folder, workspaceRecordFileName(key));
    if (record === undefined) {
      await fs.promises.rm(file, { force: true });
      return;
    }
    await fs.promises.mkdir(this.folder, { recursive: true });
    const temporary = `${file}.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.promises.writeFile(temporary, serializeWorkspaceRecord(record));
    await fs.promises.rename(temporary, file);
  }

  /**
   * Runs `task` while no other VS Code window is locking or unlocking. The
   * "busy" sign is a folder: making a folder that already exists fails, so
   * only one window can hold it at a time.
   */
  async whileBusy<T>(task: () => Promise<T>): Promise<T> {
    const sign = path.join(this.folder, "busy");
    await fs.promises.mkdir(this.folder, { recursive: true });
    const giveUpAt = Date.now() + BUSY_WAIT_MS;
    for (;;) {
      try {
        await fs.promises.mkdir(sign);
        // Note which process holds the sign, so others can tell if it stopped (see ownerStopped).
        await fs.promises.writeFile(path.join(sign, BUSY_OWNER_FILE), String(process.pid)).catch(() => undefined);
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== "EEXIST") {
          throw error;
        }
      }
      try {
        if (ownerStopped(sign) || Date.now() - fs.statSync(sign).mtimeMs > BUSY_STALE_MS) {
          fs.rmSync(sign, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue; // the sign went away while checking it
      }
      if (Date.now() > giveUpAt) {
        log.warn("Another VS Code window stayed busy with AI LockDown for too long, so this one went ahead.");
        break;
      }
      await sleep(100 + Math.floor(Math.random() * 100));
    }
    try {
      return await task();
    } finally {
      await fs.promises.rm(sign, { recursive: true, force: true });
    }
  }

  /** Calls `listener` whenever another window (or this one) changes the file. */
  watch(listener: () => void): vscode.Disposable {
    const onChange = (): void => listener();
    fs.watchFile(this.file, { interval: WATCH_INTERVAL_MS, persistent: false }, onChange);
    return new vscode.Disposable(() => fs.unwatchFile(this.file, onChange));
  }
}
