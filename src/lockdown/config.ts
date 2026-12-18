// Reads AI LockDown's own settings ("aiLockdown.*"). Values of the wrong type
// (hand-edited settings.json) fall back to the defaults.

import * as vscode from "vscode";

export type RestartMode = "ask" | "always" | "never";

export interface LockdownConfig {
  blockBuiltInAI: boolean;
  blockInlineSuggestions: boolean;
  blockExtensions: boolean;
  detectAIExtensions: boolean;
  blockTerminalTools: boolean;
  restartExtensions: RestartMode;
  allowEarlyUnlock: boolean;
  confirmUnlock: boolean;
  lockWhenOpened: boolean;
  extraExtensions: string[];
  allowedExtensions: string[];
  extraTerminalCommands: string[];
}

export const SECTION = "aiLockdown";

export function readConfig(): LockdownConfig {
  const config = vscode.workspace.getConfiguration(SECTION);
  const flag = (key: string, fallback: boolean): boolean => {
    const value = config.get<unknown>(key);
    return typeof value === "boolean" ? value : fallback;
  };
  const list = (key: string): string[] => {
    const value = config.get<unknown>(key);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  };
  const restart = config.get<unknown>("restartExtensions");
  return {
    blockBuiltInAI: flag("blockBuiltInAI", true),
    blockInlineSuggestions: flag("blockInlineSuggestions", true),
    blockExtensions: flag("blockExtensions", true),
    detectAIExtensions: flag("detectAIExtensions", true),
    blockTerminalTools: flag("blockTerminalTools", true),
    restartExtensions: restart === "always" || restart === "never" ? restart : "ask",
    allowEarlyUnlock: flag("allowEarlyUnlock", true),
    confirmUnlock: flag("confirmUnlock", false),
    lockWhenOpened: flag("lockWhenOpened", false),
    extraExtensions: list("extraExtensions"),
    allowedExtensions: list("allowedExtensions"),
    extraTerminalCommands: list("extraTerminalCommands"),
  };
}
