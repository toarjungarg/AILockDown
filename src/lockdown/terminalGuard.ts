// Stops AI command line tools in VS Code's terminal while locked, two ways:
//  1. Stand-in scripts ("shims", see src/core/shims.ts) go first in the
//     terminal's PATH, so typing a blocked tool's name runs the stand-in.
//  2. VS Code reports each command a terminal starts (shell integration). If
//     a blocked tool starts anyway (an alias, or its full path), AI LockDown
//     presses Ctrl+C in that terminal.

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { type CommandMatch, type TerminalRules, findAiCommand } from "../core/commandLine";
import { BLOCKED_EXIT_CODE, shimFiles } from "../core/shims";
import { buildTerminalRules, shimCommands, toolName } from "../core/terminalRules";
import { errorText, log } from "../log";
import { dialogs } from "../ui/dialogs";

/**
 * How long a command may run before AI LockDown presses Ctrl+C. The stand-in
 * normally stops it in a few milliseconds, but the very first run of a
 * freshly written script can take a quarter of a second, and pressing Ctrl+C
 * during that would hide the stand-in's own exit code.
 */
const STAND_IN_GRACE_MS = 1000;
/** How often to look for the end of the command while waiting for the stand-in. */
const CHECK_POLL_MS = 25;
/** How long to wait before pressing Ctrl+C a second time (some tools ask "press again to exit"). */
const SECOND_PRESS_MS = 600;
/** Show the "stopped" message at most this often per tool. */
const NOTICE_COOLDOWN_MS = 10_000;
const CTRL_C = "\u0003";

export interface StoppedTool {
  name: string;
  match: CommandMatch;
  /** "blocked": the stand-in stopped it. "interrupted": AI LockDown pressed Ctrl+C. */
  how: "blocked" | "interrupted";
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class TerminalGuard implements vscode.Disposable {
  readonly binFolder: string;
  private active = false;
  private rules: TerminalRules = buildTerminalRules([]);
  private readonly ended = new WeakMap<vscode.TerminalShellExecution, number | undefined>();
  private readonly lastNotice = new Map<string, number>();
  private readonly stopped = new vscode.EventEmitter<StoppedTool>();
  readonly onDidStop = this.stopped.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.binFolder = path.join(context.globalStorageUri.fsPath, "bin");
    this.disposables.push(
      this.stopped,
      vscode.window.onDidStartTerminalShellExecution((event) => this.onStart(event)),
      vscode.window.onDidEndTerminalShellExecution((event) => this.ended.set(event.execution, event.exitCode)),
    );
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Turns the guard on (with the user's extra commands) or off. */
  async setActive(active: boolean, extraCommands: readonly string[]): Promise<void> {
    this.active = active;
    const environment = this.context.environmentVariableCollection;
    if (active) {
      this.rules = buildTerminalRules(extraCommands);
      await this.writeShims(shimCommands(extraCommands));
      environment.description = new vscode.MarkdownString("AI LockDown stops AI command line tools in this terminal while AI tools are locked.");
      // At process creation for every terminal, and again after the shell's own
      // startup files (which often add folders to the front of PATH).
      environment.prepend("PATH", this.binFolder + path.delimiter, { applyAtProcessCreation: true, applyAtShellIntegration: true });
    } else {
      environment.clear();
      await fs.promises.rm(this.binFolder, { recursive: true, force: true });
    }
  }

  private async writeShims(commands: readonly string[]): Promise<void> {
    await fs.promises.mkdir(this.binFolder, { recursive: true });
    const wanted = new Set<string>();
    for (const command of commands) {
      for (const file of shimFiles(command, process.platform)) {
        const target = path.join(this.binFolder, file.name);
        await fs.promises.writeFile(target, file.content, { mode: 0o755 });
        await fs.promises.chmod(target, 0o755);
        wanted.add(file.name);
      }
    }
    for (const name of await fs.promises.readdir(this.binFolder)) {
      if (!wanted.has(name)) {
        await fs.promises.rm(path.join(this.binFolder, name), { force: true });
      }
    }
  }

  private onStart(event: vscode.TerminalShellExecutionStartEvent): void {
    if (!this.active) {
      return;
    }
    const match = findAiCommand(event.execution.commandLine.value, this.rules);
    if (match !== undefined) {
      void this.stop(event.terminal, event.execution, match).catch((error) => log.error(`Couldn't stop a terminal command: ${errorText(error)}`));
    }
  }

  private async stop(terminal: vscode.Terminal, execution: vscode.TerminalShellExecution, match: CommandMatch): Promise<void> {
    const giveUpAt = Date.now() + STAND_IN_GRACE_MS;
    while (!this.ended.has(execution) && Date.now() < giveUpAt) {
      await sleep(CHECK_POLL_MS);
    }
    let how: StoppedTool["how"];
    if (this.ended.has(execution)) {
      if (this.ended.get(execution) !== BLOCKED_EXIT_CODE) {
        return; // it finished by itself before anything needed stopping
      }
      how = "blocked";
    } else {
      terminal.sendText(CTRL_C, false);
      await sleep(SECOND_PRESS_MS);
      if (!this.ended.has(execution)) {
        terminal.sendText(CTRL_C, false);
      }
      how = "interrupted";
    }
    const name = toolName(match);
    log.info(`${how === "blocked" ? "Blocked" : "Stopped"} ${name} in the terminal "${terminal.name}" (found "${match.found}").`);
    this.stopped.fire({ name, match, how });
    const now = Date.now();
    if (now - (this.lastNotice.get(name) ?? 0) > NOTICE_COOLDOWN_MS) {
      this.lastNotice.set(name, now);
      const choice = await dialogs.warn(`AI LockDown stopped ${name} in the terminal. AI tools are locked.`, "Unlock", "Show What's Locked");
      if (choice === "Unlock") {
        await vscode.commands.executeCommand("aiLockdown.unlock");
      } else if (choice === "Show What's Locked") {
        await vscode.commands.executeCommand("aiLockdown.showStatus");
      }
    }
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
