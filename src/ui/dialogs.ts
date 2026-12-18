// Every message and picker AI LockDown shows goes through this object, so the
// tests can answer them automatically instead of a person clicking.

import * as vscode from "vscode";

/** How long a short confirmation stays in the status bar, in milliseconds. */
const FLASH_MS = 4000;

export const dialogs = {
  info(message: string, ...actions: string[]): Thenable<string | undefined> {
    return vscode.window.showInformationMessage(message, ...actions);
  },
  warn(message: string, ...actions: string[]): Thenable<string | undefined> {
    return vscode.window.showWarningMessage(message, ...actions);
  },
  /** A modal "Are you sure?" box. True when the person clicks `action`. */
  async confirm(message: string, detail: string, action: string): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true, detail }, action)) === action;
  },
  /** A short message in the status bar that goes away by itself. */
  flash(message: string): void {
    vscode.window.setStatusBarMessage(message, FLASH_MS);
  },
  pick<T extends vscode.QuickPickItem>(items: T[], options: vscode.QuickPickOptions): Thenable<T | undefined> {
    return vscode.window.showQuickPick(items, options);
  },
  pickMany<T extends vscode.QuickPickItem>(items: T[], options: vscode.QuickPickOptions): Thenable<T[] | undefined> {
    return vscode.window.showQuickPick(items, { ...options, canPickMany: true });
  },
  input(options: vscode.InputBoxOptions): Thenable<string | undefined> {
    return vscode.window.showInputBox(options);
  },
};
