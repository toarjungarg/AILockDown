// AI LockDown: lock every AI tool in VS Code with one toggle.
// VS Code calls activate() once each window has started.

import * as vscode from "vscode";
import { allowExtension, blockExtension, lockFor, toggleWorkspaceAutoLock } from "./commands";
import { LockController } from "./lockdown/controller";
import { StateStore } from "./lockdown/stateStore";
import { TerminalGuard } from "./lockdown/terminalGuard";
import { createLog, errorText, log } from "./log";
import { LockStatusBar } from "./ui/statusBar";
import { showStatus } from "./ui/statusView";

/** What activate() returns (used by the tests). */
export interface AiLockdownApi {
  controller: LockController;
  guard: TerminalGuard;
  statusBar: LockStatusBar;
  store: StateStore;
  /** Settles once this window has caught up with the saved lock state. */
  ready: Promise<void>;
}

export function activate(context: vscode.ExtensionContext): AiLockdownApi {
  context.subscriptions.push(createLog());
  const store = new StateStore(context.globalStorageUri.fsPath, context.globalState);
  const guard = new TerminalGuard(context);
  const statusBar = new LockStatusBar();
  const controller = new LockController(context, store, guard, statusBar);
  context.subscriptions.push(guard, statusBar, controller);

  const register = (id: string, run: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...args: unknown[]) => {
        try {
          return await run(...args);
        } catch (error) {
          log.error(`${id} failed: ${errorText(error)}`);
          void vscode.window.showErrorMessage(`AI LockDown: ${errorText(error)}`);
          return undefined;
        }
      }),
    );
  };
  register("aiLockdown.toggle", () => controller.toggle());
  register("aiLockdown.lock", () => controller.lock());
  register("aiLockdown.lockFor", (minutes) => lockFor(controller, minutes));
  register("aiLockdown.unlock", () => controller.unlock());
  register("aiLockdown.showStatus", () => showStatus(controller));
  register("aiLockdown.blockExtension", () => blockExtension(controller));
  register("aiLockdown.allowExtension", () => allowExtension(controller));
  register("aiLockdown.toggleWorkspaceAutoLock", () => toggleWorkspaceAutoLock());
  register("aiLockdown.showLog", () => log.show());

  const ready = controller.init().catch((error) => log.error(`Couldn't start: ${errorText(error)}`));
  return { controller, guard, statusBar, store, ready };
}

export function deactivate(): void {
  // Nothing to do: the lock is saved on disk and stays until it's unlocked.
}
