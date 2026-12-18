// Builds the terminal rules from the catalog plus the user's extra commands,
// and finds a friendly name for a match.

import { AI_COMMANDS, AI_INSTALLER_URLS, AI_PACKAGES } from "../catalog/aiTools";
import type { CommandMatch, TerminalRules } from "./commandLine";
import { isSafeCommandName } from "./shims";

function cleanExtras(extraCommands: readonly string[]): string[] {
  return extraCommands.map((name) => name.trim().toLowerCase()).filter(isSafeCommandName);
}

export function buildTerminalRules(extraCommands: readonly string[]): TerminalRules {
  const commands = new Set<string>();
  const subcommands = new Map<string, Set<string>>();
  for (const entry of AI_COMMANDS) {
    if (entry.subcommands === undefined) {
      commands.add(entry.command);
    } else {
      subcommands.set(entry.command, new Set(entry.subcommands));
    }
  }
  for (const name of cleanExtras(extraCommands)) {
    commands.add(name);
  }
  return {
    commands,
    subcommands,
    packages: new Set(AI_PACKAGES.map((entry) => entry.name)),
    installerUrls: AI_INSTALLER_URLS.map((entry) => entry.part),
  };
}

/** Commands that get a stand-in script (the ones blocked outright, not by subcommand). */
export function shimCommands(extraCommands: readonly string[]): string[] {
  const names = AI_COMMANDS.filter((entry) => entry.subcommands === undefined).map((entry) => entry.command);
  return [...new Set([...names, ...cleanExtras(extraCommands)])].filter(isSafeCommandName);
}

/** A friendly name for what was found, like "Aider" or "my-tool". */
export function toolName(match: CommandMatch): string {
  const command = match.found.split(" ")[0];
  return (
    AI_COMMANDS.find((entry) => entry.command === command)?.name ??
    AI_PACKAGES.find((entry) => entry.name === match.found)?.tool ??
    AI_INSTALLER_URLS.find((entry) => entry.part === match.found)?.tool ??
    match.found
  );
}

/** How many terminal commands are stopped, for summaries. */
export function terminalCommandCount(extraCommands: readonly string[]): number {
  return new Set([...AI_COMMANDS.map((entry) => entry.command), ...cleanExtras(extraCommands)]).size;
}
