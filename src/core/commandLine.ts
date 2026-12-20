// Reads a terminal command line the way a shell would and finds AI tools in
// it: a blocked command ("tool --flag"), a blocked subcommand ("gh copilot"),
// a tool run through a package runner ("npx some-package"), an install
// ("npm install -g some-package") or an install script fetched with curl.
// Pure functions; the terminal side is in src/lockdown/terminalGuard.ts.

export interface TerminalRules {
  /** Commands blocked outright, lowercase, without a file extension. */
  commands: ReadonlySet<string>;
  /** Commands blocked only with certain subcommands (like "gh copilot"). */
  subcommands: ReadonlyMap<string, ReadonlySet<string>>;
  /** Package names (npm, pip, Homebrew) that install or run an AI tool, lowercase. */
  packages: ReadonlySet<string>;
  /** Text found in the address of an AI tool's install script, lowercase. */
  installerUrls: readonly string[];
}

export interface CommandMatch {
  /** What was found: a command, "command subcommand", a package or an address. */
  found: string;
  kind: "command" | "subcommand" | "runner" | "install" | "installer";
}

/** How deep `bash -c "..."` style command lines are followed. */
const MAX_NESTING = 3;

const SEPARATORS = new Set([";", "&", "|", "(", ")", "\n", "\r", "`"]);
// A backslash only escapes these; elsewhere it stays (so Windows paths survive).
const ESCAPABLE = new Set([" ", "\t", "\"", "'", "\\", ";", "&", "|", "(", ")", "$", "`", "<", ">", "*", "?", "[", "]", "#", "~", "!", "{", "}"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const KEYWORDS = new Set(["!", "{", "}", "if", "then", "else", "elif", "do", "while", "until"]);

/** Commands that run another command after their own flags. */
const WRAPPERS: Record<string, { valueFlags: readonly string[]; positional?: number }> = {
  sudo: { valueFlags: ["-u", "-g", "-h", "-p", "-r", "-t", "-U", "-C", "-D", "-T", "--user", "--group", "--host", "--prompt", "--role", "--type", "--other-user", "--chdir"] },
  doas: { valueFlags: ["-u", "-C"] },
  env: { valueFlags: ["-u", "--unset", "-C", "--chdir", "-P"] },
  nohup: { valueFlags: [] },
  nice: { valueFlags: ["-n", "--adjustment"] },
  time: { valueFlags: ["-f", "--format", "-o", "--output"] },
  caffeinate: { valueFlags: ["-t", "-w"] },
  timeout: { valueFlags: ["-s", "--signal", "-k", "--kill-after"], positional: 1 },
  stdbuf: { valueFlags: ["-i", "-o", "-e"] },
  chronic: { valueFlags: [] },
  unbuffer: { valueFlags: [] },
  xargs: { valueFlags: ["-I", "-L", "-n", "-P", "-s", "-d", "-E", "-a"] },
  exec: { valueFlags: ["-a"] },
  command: { valueFlags: [] },
  builtin: { valueFlags: [] },
  noglob: { valueFlags: [] },
  nocorrect: { valueFlags: [] },
};

/** Shells whose -c (or -Command) argument is a whole command line. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell"]);

/** Package managers and the words that make them install something. */
const INSTALLERS: Record<string, readonly string[]> = {
  npm: ["install", "i", "add", "in", "isntall"],
  pnpm: ["add", "install", "i"],
  yarn: ["add", "install"],
  bun: ["add", "install", "i"],
  pip: ["install"],
  pip3: ["install"],
  pipx: ["install"],
  uv: ["install", "add"],
  poetry: ["add"],
  pdm: ["add"],
  conda: ["install"],
  mamba: ["install"],
  brew: ["install", "reinstall"],
  winget: ["install"],
  choco: ["install"],
  scoop: ["install"],
  cargo: ["install"],
  go: ["install"],
};

/** Commands that download things (install scripts come through these). */
const DOWNLOADERS = new Set(["curl", "wget", "irm", "iwr", "invoke-restmethod", "invoke-webrequest", "http", "aria2c"]);

/** Programs that run a script file (the script's path can show the tool). */
const SCRIPT_RUNNERS = new Set(["node", "bun", "deno", "tsx", "ts-node"]);

const PYTHONS = new Set(["python", "python3", "py"]);

/**
 * Splits a command line into commands (split at ; & | ( ) and newlines), each
 * a list of words with quotes removed. Text after an unquoted # is a comment.
 */
export function splitCommandLine(line: string): string[][] {
  const segments: string[][] = [];
  let words: string[] = [];
  let current = "";
  let inWord = false;
  let quote: "'" | "\"" | null = null;
  const endWord = (): void => {
    if (inWord) {
      words.push(current);
      current = "";
      inWord = false;
    }
  };
  const endSegment = (): void => {
    endWord();
    if (words.length > 0) {
      segments.push(words);
      words = [];
    }
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else if (quote === "\"" && ch === "\\" && (next === "\"" || next === "\\" || next === "$" || next === "`")) {
        current += next;
        i++;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === "\"") {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && next === "\n") {
      i++; // a line continuation joins the two lines
    } else if (ch === "\\" && next !== undefined && ESCAPABLE.has(next)) {
      current += next;
      inWord = true;
      i++;
    } else if (ch === " " || ch === "\t") {
      endWord();
    } else if (ch === "#" && !inWord) {
      while (i + 1 < line.length && line[i + 1] !== "\n") {
        i++;
      }
    } else if (ch === "$" && next === "(") {
      endSegment();
      i++;
    } else if (SEPARATORS.has(ch)) {
      endSegment();
    } else {
      current += ch;
      inWord = true;
    }
  }
  endSegment();
  return segments;
}

/**
 * The command's bare name: no folder, no leading backslash (which skips shell
 * aliases), lowercase, and without a Windows program extension.
 */
export function commandName(word: string): string {
  let name = word.replace(/^\\+/, "");
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash !== -1) {
    name = name.slice(slash + 1);
  }
  return name.toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, "");
}

/** A package name without its version or extras ("pkg@1.2", "pkg==1.2" and "pkg [extra]" give "pkg"). */
export function normalizePackage(word: string): string {
  let name = word.trim().toLowerCase().replace(/^(npm|jsr|pypi):/, "");
  const at = name.indexOf("@", name.startsWith("@") ? 1 : 0);
  if (at > 0) {
    name = name.slice(0, at);
  }
  // Cut at the first "[" or version operator, then drop the spaces before it. One pass over the
  // text (a pattern like /\s*(==|>=).*$/ gets much slower as the text gets longer).
  const cut = name.search(/\[|===|==|>=|<=|~=|!=|>|</);
  return (cut === -1 ? name : name.slice(0, cut)).trim();
}

/** Index of the word that is the command itself, after assignments and wrappers (-1 if none). */
function commandIndex(words: readonly string[]): number {
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (ASSIGNMENT.test(word)) {
      i++;
      continue;
    }
    const name = commandName(word);
    if (KEYWORDS.has(name)) {
      i++;
      continue;
    }
    const wrapper = WRAPPERS[name];
    if (wrapper === undefined) {
      return i;
    }
    if (name === "command" && (words[i + 1] === "-v" || words[i + 1] === "-V")) {
      return -1; // `command -v tool` only looks the tool up
    }
    i++;
    let positional = wrapper.positional ?? 0;
    while (i < words.length) {
      const arg = words[i];
      if (name === "env" && ASSIGNMENT.test(arg)) {
        i++;
      } else if (arg === "--") {
        i++;
        break;
      } else if (arg.startsWith("-") && arg.length > 1) {
        i += wrapper.valueFlags.includes(arg) ? 2 : 1;
      } else if (positional > 0) {
        positional--;
        i++;
      } else {
        break;
      }
    }
  }
  return -1;
}

function firstPositional(args: readonly string[]): string | undefined {
  return args.find((arg) => !arg.startsWith("-"));
}

/** The command line inside `bash -c "..."`, `pwsh -Command ...`, `cmd /c ...` or `eval ...`. */
function nestedCommandLine(name: string, args: readonly string[]): string | undefined {
  if (name === "eval") {
    return args.join(" ");
  }
  if (name === "cmd") {
    const at = args.findIndex((arg) => /^\/[ck]$/i.test(arg));
    return at === -1 ? undefined : args.slice(at + 1).join(" ");
  }
  if (!SHELLS.has(name)) {
    return undefined;
  }
  const at = args.findIndex((arg) => /^-(command|c)$/i.test(arg) || /^-[a-z]*c[a-z]*$/.test(arg));
  if (at === -1) {
    return undefined;
  }
  return name === "pwsh" || name === "powershell" ? args.slice(at + 1).join(" ") : args[at + 1];
}

/** The package or tool a package runner (npx, uvx, pipx run, ...) is asked to run. */
function runnerTargets(name: string, args: readonly string[]): string[] {
  let rest: readonly string[] | undefined;
  let packageFlags: readonly string[] = [];
  let valueFlags: readonly string[] = [];
  const first = args[0]?.toLowerCase();
  if (name === "npx" || name === "pnpx" || name === "bunx") {
    rest = args;
  } else if (name === "npm" && (first === "exec" || first === "x")) {
    rest = args.slice(1);
  } else if ((name === "pnpm" || name === "yarn") && (first === "dlx" || first === "exec")) {
    rest = args.slice(1);
  } else if (name === "bun" && first === "x") {
    rest = args.slice(1);
  } else if (name === "deno" && (first === "run" || first === "x")) {
    rest = args.slice(1);
  }
  if (rest !== undefined) {
    packageFlags = ["-p", "--package"];
    valueFlags = ["-p", "--package", "-c", "--call", "--registry", "--cache", "--userconfig"];
  } else if (name === "pipx" && first === "run") {
    rest = args.slice(1);
    packageFlags = ["--spec"];
    valueFlags = ["--spec", "--python", "--pip-args", "--index-url"];
  } else if (name === "uvx" || (name === "uv" && first === "run")) {
    rest = name === "uvx" ? args : args.slice(1);
    packageFlags = ["--from", "--with"];
    valueFlags = ["--from", "--with", "--python", "-p", "--index-url", "--with-requirements"];
  } else if (name === "uv" && first === "tool" && (args[1] === "run" || args[1] === "install")) {
    rest = args.slice(2);
    packageFlags = ["--from", "--with"];
    valueFlags = ["--from", "--with", "--python", "-p", "--index-url"];
  }
  if (rest === undefined) {
    return [];
  }
  const targets: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--") {
      if (i + 1 < rest.length) {
        targets.push(rest[i + 1]);
      }
      break;
    }
    if (arg.startsWith("-")) {
      const eq = arg.indexOf("=");
      const flag = eq > 0 ? arg.slice(0, eq) : arg;
      if (packageFlags.includes(flag)) {
        const value = eq > 0 ? arg.slice(eq + 1) : rest[i + 1];
        if (value !== undefined) {
          targets.push(value);
        }
      }
      if (eq === -1 && valueFlags.includes(arg)) {
        i++;
      }
      continue;
    }
    targets.push(arg);
    break;
  }
  return targets;
}

function matchSegment(words: readonly string[], rules: TerminalRules, depth: number): CommandMatch | undefined {
  const at = commandIndex(words);
  if (at === -1) {
    return undefined;
  }
  let name = commandName(words[at]);
  let args = words.slice(at + 1);

  const nested = nestedCommandLine(name, args);
  if (nested !== undefined) {
    const inner = findAiCommand(nested, rules, depth + 1);
    if (inner !== undefined) {
      return inner;
    }
  }

  if (rules.commands.has(name)) {
    return { found: name, kind: "command" };
  }
  const subcommands = rules.subcommands.get(name);
  if (subcommands !== undefined) {
    const sub = firstPositional(args)?.toLowerCase();
    if (sub !== undefined && subcommands.has(sub)) {
      return { found: `${name} ${sub}`, kind: "subcommand" };
    }
  }

  for (const target of runnerTargets(name, args)) {
    const pkg = normalizePackage(target);
    if (rules.packages.has(pkg) || rules.commands.has(commandName(pkg))) {
      return { found: pkg, kind: "runner" };
    }
  }

  if (PYTHONS.has(name) && args[0] === "-m" && args[1] !== undefined) {
    const module = args[1].toLowerCase();
    if (module === "pip") {
      name = "pip";
      args = args.slice(2);
    } else if (rules.commands.has(module) || rules.packages.has(module) || rules.commands.has(module.replace(/_/g, "-"))) {
      return { found: module, kind: "runner" };
    }
  }

  const verbs = INSTALLERS[name];
  if (verbs !== undefined && args.some((arg) => verbs.includes(arg.toLowerCase()))) {
    for (const arg of args) {
      if (!arg.startsWith("-")) {
        const pkg = normalizePackage(arg);
        if (rules.packages.has(pkg)) {
          return { found: pkg, kind: "install" };
        }
      }
    }
  }

  if (DOWNLOADERS.has(name)) {
    for (const arg of args) {
      const lower = arg.toLowerCase();
      const url = rules.installerUrls.find((part) => lower.includes(part));
      if (url !== undefined) {
        return { found: url, kind: "installer" };
      }
    }
  }

  if (SCRIPT_RUNNERS.has(name)) {
    const script = firstPositional(args);
    if (script !== undefined) {
      const path = script.toLowerCase().replace(/\\/g, "/");
      for (const pkg of rules.packages) {
        if (path.includes(`node_modules/${pkg}/`)) {
          return { found: pkg, kind: "runner" };
        }
      }
    }
  }
  return undefined;
}

/** Finds the first AI tool in a terminal command line, or undefined if there's none. */
export function findAiCommand(line: string, rules: TerminalRules, depth = 0): CommandMatch | undefined {
  if (depth > MAX_NESTING) {
    return undefined;
  }
  for (const words of splitCommandLine(line)) {
    const match = matchSegment(words, rules, depth);
    if (match !== undefined) {
      return match;
    }
  }
  return undefined;
}
