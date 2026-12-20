// Tests for the real catalog of AI tools (src/catalog/aiTools.ts): the list
// is well formed, and real command lines are caught while everyday ones aren't.

import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_COMMANDS, AI_EXTENSIONS, AI_INSTALLER_URLS, AI_PACKAGES, AI_SETTINGS, RESTART_SETTING_KEYS } from "../../src/catalog/aiTools";
import { findAiCommand } from "../../src/core/commandLine";
import { isSafeCommandName } from "../../src/core/shims";
import { buildTerminalRules, shimCommands, terminalCommandCount, toolName } from "../../src/core/terminalRules";

const rules = buildTerminalRules([]);
const name = (line: string): string | undefined => {
  const match = findAiCommand(line, rules);
  return match === undefined ? undefined : toolName(match);
};

test("catalog: extension IDs are lowercase, unique and well formed", () => {
  const ids = AI_EXTENSIONS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)?$/, id);
  }
  assert.ok(ids.length >= 40);
});

test("catalog: commands, packages and settings are unique and safe", () => {
  const commands = AI_COMMANDS.map((entry) => entry.command);
  assert.equal(new Set(commands).size, commands.length);
  for (const command of commands) {
    assert.equal(isSafeCommandName(command), true, command);
  }
  const packages = AI_PACKAGES.map((entry) => entry.name);
  assert.equal(new Set(packages).size, packages.length);
  const keys = AI_SETTINGS.map((entry) => entry.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(AI_INSTALLER_URLS.every((entry) => entry.part === entry.part.toLowerCase()));
  assert.ok(!shimCommands([]).includes("gh"), "commands blocked by subcommand get no stand-in");
  assert.ok(shimCommands(["My-Tool", "../bad"]).includes("my-tool"));
  assert.ok(!shimCommands(["../bad"]).includes("../bad"));
  assert.equal(terminalCommandCount([]), commands.length);
  assert.equal(terminalCommandCount(["claude", "new-tool"]), commands.length + 1);
});

test("catalog: coding agents are caught however they're started", () => {
  const cases: [string, string][] = [
    ["claude", "Claude Code"],
    ["claude -p 'write my lab'", "Claude Code"],
    ["~/.local/bin/claude --continue", "Claude Code"],
    ["npx @anthropic-ai/claude-code", "Claude Code"],
    ["npm install -g @anthropic-ai/claude-code", "Claude Code"],
    ["brew install --cask claude-code", "Claude Code"],
    ["curl -fsSL https://claude.ai/install.sh | bash", "Claude Code"],
    ["node /opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js", "Claude Code"],
    ["codex", "Codex CLI"],
    ["codex exec 'fix the tests'", "Codex CLI"],
    ["npx -y @openai/codex", "Codex CLI"],
    ["brew install codex", "Codex CLI"],
    ["gemini", "Gemini CLI"],
    ["npm i -g @google/gemini-cli", "Gemini CLI"],
    ["copilot", "GitHub Copilot CLI"],
    ["gh copilot suggest 'undo commit'", "GitHub Copilot in the GitHub CLI"],
    ["code chat 'explain this'", "VS Code chat from the terminal"],
    ["aider --model x", "Aider"],
    ["pip install aider-chat", "Aider"],
    ["uvx --from aider-chat aider", "Aider"],
    ["python -m aider", "Aider"],
    ["q chat", "Amazon Q CLI"],
    ["ollama run llama3", "Ollama"],
    ["cursor-agent", "Cursor Agent"],
    ["opencode", "opencode"],
    ["bash -lc 'cd lab && codex'", "Codex CLI"],
    ["sudo claude", "Claude Code"],
  ];
  for (const [line, expected] of cases) {
    assert.equal(name(line), expected, line);
  }
});

test("catalog: everyday commands are not caught", () => {
  for (const line of [
    "gh pr list",
    "gh repo view",
    "code .",
    "code --install-extension x.vsix",
    "q",
    "ollama list",
    "ollama serve",
    "pip install openai",
    "npm install express",
    "git commit -m 'add claude to the blocked list'",
    "cat claude-commands.txt",
    "echo codex",
    "which claude",
    "ls ~/.codex",
    "grep -r gemini src",
    "make",
    "g++ main.cpp -o main",
    "python3 lab1.py",
  ]) {
    assert.equal(name(line), undefined, line);
  }
});

test("catalog: the user's extra commands are caught too", () => {
  const extra = buildTerminalRules(["my-ai-helper"]);
  assert.equal(findAiCommand("my-ai-helper --go", extra)?.found, "my-ai-helper");
  assert.equal(findAiCommand("my-ai-helper --go", rules), undefined);
});

test("catalog: the setting that restarts VS Code's extension host is marked", () => {
  assert.ok(RESTART_SETTING_KEYS.includes("chat.disableAIFeatures"));
  for (const key of RESTART_SETTING_KEYS) {
    assert.ok(AI_SETTINGS.some((item) => item.key === key && item.restartsExtensionHost === true), `${key} is not marked in the catalog.`);
  }
});
