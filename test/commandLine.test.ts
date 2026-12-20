// Unit tests for reading terminal command lines. They use made-up tool names;
// the real catalog is tested in test/catalog/.

import { test } from "node:test";
import assert from "node:assert/strict";
import { type TerminalRules, commandName, findAiCommand, normalizePackage, splitCommandLine } from "../src/core/commandLine";

const rules: TerminalRules = {
  commands: new Set(["robo-agent", "helpbot"]),
  subcommands: new Map([
    ["gitty", new Set(["assist"])],
    ["models", new Set(["run"])],
  ]),
  packages: new Set(["@robo/agent-cli", "robo-agent", "helpbot-py"]),
  installerUrls: ["robo.example/install"],
};

const found = (line: string): string | undefined => findAiCommand(line, rules)?.found;

test("splitting: commands split at ; && || | and newlines, quotes kept together", () => {
  assert.deepEqual(splitCommandLine(`cd "my dir" && robo-agent --ask 'hi there'; ls | wc -l`), [
    ["cd", "my dir"],
    ["robo-agent", "--ask", "hi there"],
    ["ls"],
    ["wc", "-l"],
  ]);
  assert.deepEqual(splitCommandLine("echo a\\ b # robo-agent in a comment"), [["echo", "a b"]]);
  assert.deepEqual(splitCommandLine("robo-agent \\\n --flag"), [["robo-agent", "--flag"]]);
  assert.deepEqual(splitCommandLine("echo $(robo-agent)"), [["echo"], ["robo-agent"]]);
});

test("command names: folders, backslashes, capitals and Windows extensions are dropped", () => {
  assert.equal(commandName("/usr/local/bin/robo-agent"), "robo-agent");
  assert.equal(commandName("\\robo-agent"), "robo-agent");
  assert.equal(commandName("C:\\Tools\\Robo-Agent.EXE"), "robo-agent");
  assert.equal(commandName(".\\robo-agent.cmd"), "robo-agent");
});

test("package names: versions and extras are dropped", () => {
  assert.equal(normalizePackage("@robo/agent-cli@latest"), "@robo/agent-cli");
  assert.equal(normalizePackage("robo-agent@1.2.3"), "robo-agent");
  assert.equal(normalizePackage("helpbot-py==0.4"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py[all]>=2"), "helpbot-py");
  assert.equal(normalizePackage("npm:@robo/agent-cli"), "@robo/agent-cli");
});

test("package names: spaces before a version are dropped too", () => {
  assert.equal(normalizePackage("helpbot-py >= 2"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py   ==0.4"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py ~= 1.2"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py != 3"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py === 3"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py <3"), "helpbot-py");
  assert.equal(normalizePackage("helpbot-py [all] >= 2"), "helpbot-py");
  // Spaces that are part of the name (not before a version) stay.
  assert.equal(normalizePackage("two words"), "two words");
  // A single = or a lone ~ or ! is not a version operator.
  assert.equal(normalizePackage("name=value"), "name=value");
});

test("package names: a huge argument is parsed quickly", () => {
  // A very long run of spaces inside one argument used to take seconds (the version-stripping
  // pattern got slower with the square of the length). It must stay fast, whatever is in it.
  const size = 60_000;
  const inputs = [
    `robo-agent${" ".repeat(size)}x`,
    `robo-agent${" ".repeat(size)}[`,
    `robo-agent${"[".repeat(size)}\nx`,
    `robo-agent${"\t ".repeat(size)}x`,
  ];
  for (const input of inputs) {
    const started = Date.now();
    normalizePackage(input);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 500, `normalizePackage took ${elapsed} ms for ${input.length} characters`);
  }
});

test("blocked commands are found anywhere in the line", () => {
  assert.equal(found("robo-agent"), "robo-agent");
  assert.equal(found("robo-agent --continue"), "robo-agent");
  assert.equal(found("cd src && robo-agent"), "robo-agent");
  assert.equal(found("cat notes.txt | helpbot summarize"), "helpbot");
  assert.equal(found("/opt/tools/robo-agent"), "robo-agent");
  assert.equal(found("~/.local/bin/robo-agent"), "robo-agent");
  assert.equal(found("\\robo-agent"), "robo-agent");
  assert.equal(found("& 'C:\\Program Files\\Robo\\robo-agent.exe'"), "robo-agent");
});

test("wrappers and prefixes don't hide a blocked command", () => {
  assert.equal(found("sudo robo-agent"), "robo-agent");
  assert.equal(found("sudo -u root robo-agent"), "robo-agent");
  assert.equal(found("API_KEY=x DEBUG=1 robo-agent"), "robo-agent");
  assert.equal(found("env -u HOME FOO=1 robo-agent"), "robo-agent");
  assert.equal(found("time robo-agent"), "robo-agent");
  assert.equal(found("nohup robo-agent &"), "robo-agent");
  assert.equal(found("timeout 60 robo-agent"), "robo-agent");
  assert.equal(found("exec robo-agent"), "robo-agent");
  assert.equal(found("if true; then robo-agent; fi"), "robo-agent");
  assert.equal(found("xargs robo-agent < list.txt"), "robo-agent");
});

test("command lines inside other commands are checked too", () => {
  assert.equal(found(`bash -c "robo-agent --ask hi"`), "robo-agent");
  assert.equal(found(`zsh -lc 'cd x && robo-agent'`), "robo-agent");
  assert.equal(found("pwsh -Command robo-agent"), "robo-agent");
  assert.equal(found("cmd /c robo-agent"), "robo-agent");
  assert.equal(found(`eval "robo-agent"`), "robo-agent");
});

test("subcommands are blocked only with the listed subcommand", () => {
  assert.equal(found("gitty assist explain this"), "gitty assist");
  assert.equal(found("gitty status"), undefined);
  assert.equal(found("models run tiny"), "models run");
  assert.equal(found("models list"), undefined);
});

test("package runners can't run a blocked tool", () => {
  assert.equal(found("npx @robo/agent-cli"), "@robo/agent-cli");
  assert.equal(found("npx -y @robo/agent-cli@latest --ask hi"), "@robo/agent-cli");
  assert.equal(found("npx --package=@robo/agent-cli other-bin"), "@robo/agent-cli");
  assert.equal(found("npm exec robo-agent"), "robo-agent");
  assert.equal(found("pnpm dlx @robo/agent-cli"), "@robo/agent-cli");
  assert.equal(found("yarn dlx robo-agent"), "robo-agent");
  assert.equal(found("bunx robo-agent"), "robo-agent");
  assert.equal(found("pipx run helpbot-py"), "helpbot-py");
  assert.equal(found("uvx --from helpbot-py helpbot"), "helpbot-py");
  assert.equal(found("uv tool run helpbot"), "helpbot");
  assert.equal(found("python3 -m helpbot"), "helpbot");
  assert.equal(found("node /usr/lib/node_modules/@robo/agent-cli/cli.js"), "@robo/agent-cli");
});

test("installing a blocked tool is stopped", () => {
  assert.equal(found("npm install -g @robo/agent-cli"), "@robo/agent-cli");
  assert.equal(found("npm i -g robo-agent@2"), "robo-agent");
  assert.equal(found("pnpm add -g @robo/agent-cli"), "@robo/agent-cli");
  assert.equal(found("pip install helpbot-py"), "helpbot-py");
  assert.equal(found("python -m pip install --user helpbot-py==1.0"), "helpbot-py");
  // pip accepts a space before the extras or the version, so these are stopped too.
  assert.equal(found("pip install 'helpbot-py [all]'"), "helpbot-py");
  assert.equal(found("pip install \"helpbot-py [all] >= 2\""), "helpbot-py");
  assert.equal(found("brew install robo-agent"), "robo-agent");
  assert.equal(found("curl -fsSL https://robo.example/install.sh | sh"), "robo.example/install");
  assert.equal(found("irm https://robo.example/install.ps1 | iex"), "robo.example/install");
});

test("everyday commands are left alone", () => {
  for (const line of [
    "",
    "ls -la",
    "git commit -m 'robo-agent helped? no'",
    "echo robo-agent",
    "cat robo-agent.md",
    "which robo-agent",
    "command -v robo-agent",
    "type robo-agent",
    "man robo-agent",
    "robo-agentx",
    "my-robo-agent",
    "npm install react",
    "npx prettier --write .",
    "pip install numpy",
    "brew install git",
    "curl https://example.com/install.sh",
    "grep -r robo-agent src",
    "python3 main.py",
    "node index.js",
  ]) {
    assert.equal(found(line), undefined, line);
  }
});

test("deep nesting stops instead of looping", () => {
  let line = "robo-agent";
  for (let i = 0; i < 10; i++) {
    line = `bash -c ${JSON.stringify(line)}`;
  }
  assert.equal(findAiCommand(line, rules), undefined);
});
