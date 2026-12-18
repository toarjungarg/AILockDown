// AI LockDown's log, shown in VS Code's Output panel ("AI LockDown").
// Every change it makes is written here, so people can see exactly what happened.

import * as vscode from "vscode";

let channel: vscode.LogOutputChannel | undefined;

export function createLog(): vscode.LogOutputChannel {
  channel = vscode.window.createOutputChannel("AI LockDown", { log: true });
  return channel;
}

export const log = {
  info(message: string): void {
    channel?.info(message);
  },
  warn(message: string): void {
    channel?.warn(message);
  },
  error(message: string): void {
    channel?.error(message);
  },
  show(): void {
    channel?.show(true);
  },
};

/** An error's message, for logs and notifications. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
