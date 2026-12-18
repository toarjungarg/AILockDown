// "Shims" are tiny stand-in scripts named like AI command line tools. While
// locked, AI LockDown puts a folder of them first in the terminal's PATH, so
// typing the tool's name runs the stand-in instead: it prints a message and
// stops with exit code 126 ("can't run this"). Unlocking deletes them.

/** Exit code the stand-ins stop with (the shell's "found but can't run" code). */
export const BLOCKED_EXIT_CODE = 126;

/** Only plain names become files, so a setting can't point a file outside the folder. */
export function isSafeCommandName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_.+-]*$/.test(name) && !name.includes("..");
}

export function blockedMessage(command: string): string {
  return `AI LockDown is on, so "${command}" is blocked. Unlock AI tools in VS Code to use it.`;
}

/** The files for one command: a shell script, plus a .cmd file on Windows. */
export function shimFiles(command: string, platform: string): { name: string; content: string }[] {
  if (!isSafeCommandName(command)) {
    return [];
  }
  const message = blockedMessage(command);
  const shell = `#!/bin/sh\n# Made by AI LockDown while AI tools are locked. Deleted when you unlock.\nprintf '%s\\n' '${message}' >&2\nexit ${BLOCKED_EXIT_CODE}\n`;
  const files = [{ name: command, content: shell }];
  if (platform === "win32") {
    files.push({
      name: `${command}.cmd`,
      content: `@echo off\r\nrem Made by AI LockDown while AI tools are locked. Deleted when you unlock.\r\necho ${message} 1>&2\r\nexit /b ${BLOCKED_EXIT_CODE}\r\n`,
    });
  }
  return files;
}
