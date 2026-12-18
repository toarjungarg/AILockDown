// The lock button in the status bar. Click it to toggle the lock; hover for
// details. While a timed lock runs, it counts down.

import * as vscode from "vscode";
import { formatRemaining } from "../core/duration";
import { type LockState, unlockedState } from "../core/state";

/** How often the countdown updates, in milliseconds. */
const TICK_MS = 1000;

/** "3:45 PM" in the person's own clock format. */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export class LockStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private state: LockState = unlockedState();
  private summary = "";
  private ticker: unknown;

  constructor() {
    this.item = vscode.window.createStatusBarItem("aiLockdown.status", vscode.StatusBarAlignment.Right, 1000);
    this.item.name = "AI LockDown";
    this.item.command = "aiLockdown.toggle";
    this.render();
    this.item.show();
  }

  /** The button's current text (used by the tests). */
  get text(): string {
    return this.item.text;
  }

  update(state: LockState, summary: string): void {
    this.state = state;
    this.summary = summary;
    const timed = state.locked && state.until !== null;
    if (timed && this.ticker === undefined) {
      this.ticker = setInterval(() => this.render(), TICK_MS);
    } else if (!timed && this.ticker !== undefined) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
    this.render();
  }

  private render(): void {
    const state = this.state;
    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.isTrusted = { enabledCommands: ["aiLockdown.lock", "aiLockdown.unlock", "aiLockdown.lockFor", "aiLockdown.showStatus"] };
    if (state.locked) {
      const left = state.until === null ? "" : ` ${formatRemaining(state.until - Date.now())}`;
      this.item.text = `$(lock) AI locked${left}`;
      this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      this.item.color = new vscode.ThemeColor("statusBarItem.warningForeground");
      this.item.accessibilityInformation = { label: `AI tools are locked${left === "" ? "" : `, ${left.trim()} left`}. Click to unlock.`, role: "button" };
      const timing =
        state.until === null
          ? `Locked at ${clockTime(state.lockedAt)}, until you unlock.`
          : `Locked at ${clockTime(state.lockedAt)}. Unlocks at ${clockTime(state.until)} (${formatRemaining(state.until - Date.now())} left).`;
      tooltip.appendMarkdown(`**AI tools are locked**\n\n${timing}\n\n${this.summary}\n\n`);
      if (state.until !== null && !state.allowEarlyUnlock) {
        tooltip.appendMarkdown("Early unlock is off for this lock.\n\n");
      }
      tooltip.appendMarkdown(
        "$(unlock) [Unlock](command:aiLockdown.unlock)&nbsp;&nbsp; $(clock) [Change the time](command:aiLockdown.lockFor)&nbsp;&nbsp; $(list-unordered) [Show what's locked](command:aiLockdown.showStatus)",
      );
    } else {
      this.item.text = "$(unlock) AI";
      this.item.backgroundColor = undefined;
      this.item.color = undefined;
      this.item.accessibilityInformation = { label: "AI tools are on. Click to lock them.", role: "button" };
      tooltip.appendMarkdown(`**AI tools are on**\n\nClick to lock them. ${this.summary}\n\n`);
      tooltip.appendMarkdown(
        "$(lock) [Lock](command:aiLockdown.lock)&nbsp;&nbsp; $(clock) [Lock for a set time](command:aiLockdown.lockFor)&nbsp;&nbsp; $(list-unordered) [Show what's locked](command:aiLockdown.showStatus)",
      );
    }
    this.item.tooltip = tooltip;
  }

  dispose(): void {
    if (this.ticker !== undefined) {
      clearInterval(this.ticker);
    }
    this.item.dispose();
  }
}
