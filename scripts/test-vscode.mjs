// Runs AI LockDown's tests inside the VS Code app already installed on this
// Mac, using a separate throwaway profile in workspace/vscode-test/, so your
// own settings and extensions are never touched. Nothing is downloaded.
//
//   node scripts/test-vscode.mjs             five VS Code launches:
//       main       lock, unlock, timers, terminal, commands (ends locked)
//       restart    blocked extensions must not load at all; then unlock
//       after      the extensions are back; settings files are exactly as before
//       untrusted  a folder that isn't trusted can't change AI LockDown's settings (test/vscode/trust.ts)
//       trusted    the same folder, trusted: its settings count (the control for "untrusted")
//   node scripts/test-vscode.mjs --packaged  installs the built .vsix and runs a short check
//
// Made-up extensions stand in for AI tools, so no real AI extension is needed.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packaged = process.argv.includes("--packaged");
// Short folder names on purpose: VS Code makes a socket file inside the profile, and macOS
// refuses socket paths longer than 103 characters.
const profile = join(root, "workspace", "vscode-test", packaged ? "pkg" : "dev");
const project = join(profile, "project");
const userData = join(profile, "user-data");
const extensionsDir = join(profile, "extensions");
const codeApp = process.env.VSCODE_BINARY ?? "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
/** How long one VS Code launch may take before it's stopped. */
const LAUNCH_TIMEOUT_MS = 240_000;

if (!existsSync(codeApp)) {
  console.error(`VS Code wasn't found at:\n  ${codeApp}\nSet VSCODE_BINARY to the path of its main program.`);
  process.exit(1);
}

// Settings that keep the test copy of VS Code quiet (no telemetry, updates or tips).
const quietSettings = {
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoCheckUpdates": false,
  "extensions.autoUpdate": "off", // newer VS Code versions rewrite false to "off" by themselves
  "extensions.ignoreRecommendations": true,
  "workbench.enableExperiments": false,
  "workbench.settings.enableNaturalLanguageSearch": false,
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "security.workspace.trust.enabled": false,
  "git.enabled": false,
  "npm.fetchOnlinePackageInfo": false,
};

// The test profile's own settings. After unlocking, both files must be exactly like this again.
const userSettings = packaged
  ? quietSettings
  : {
      ...quietSettings,
      "chat.agent.enabled": true,
      "extensions.allowed": { "*": true, "plainco.formatter": true },
      "aiLockdown.extraExtensions": ["plainco.extra-tool"],
      "aiLockdown.allowedExtensions": ["fakeai.allowed-bot"],
      "aiLockdown.extraTerminalCommands": ["fake-ai-cli", "fake_agent"],
    };
const workspaceSettings = { "editor.inlineSuggest.enabled": true };

// The "untrusted" and "trusted" phases (test/vscode/trust.ts) open a folder whose own settings
// file sets EVERY AI LockDown setting to something other than its default, with lockWhenOpened on.
// The phase checks that every aiLockdown.* setting in package.json is in this list.
const hostileFolderSettings = {
  "aiLockdown.blockBuiltInAI": false,
  "aiLockdown.blockInlineSuggestions": false,
  "aiLockdown.blockExtensions": false,
  "aiLockdown.detectAIExtensions": false,
  "aiLockdown.blockTerminalTools": false,
  "aiLockdown.restartExtensions": "never",
  "aiLockdown.allowEarlyUnlock": false,
  "aiLockdown.confirmUnlock": true,
  "aiLockdown.lockWhenOpened": true,
  "aiLockdown.extraExtensions": ["fakeco.victim"],
  "aiLockdown.allowedExtensions": ["fakeai.helper"],
  "aiLockdown.extraTerminalCommands": ["git"],
};
// Short folder names on purpose (see the note on the profile folder above).
const trustProject = join(profile, "tp");
const trustSettingsOn = {
  ...quietSettings,
  "security.workspace.trust.enabled": true, // the test profile's other phases switch it off
  "security.workspace.trust.startupPrompt": "never", // no "Do you trust this folder?" box: the folder just stays untrusted
  "security.workspace.trust.banner": "never",
};

// Made-up extensions: three look like AI tools (one of them is on the "never block" list),
// one is an everyday formatter (it adds a tool for Copilot, which must not count as AI),
// and one is blocked only because the settings name it.
const fakes = packaged
  ? []
  : [
      { publisher: "fakeai", name: "ghostwriter", displayName: "Fake Ghostwriter", categories: ["AI"], runs: true },
      { publisher: "fakeai", name: "helper-chat", displayName: "Fake Helper Chat", categories: ["Chat"], runs: false },
      { publisher: "fakeai", name: "allowed-bot", displayName: "Fake Allowed Bot", categories: ["AI"], runs: true },
      { publisher: "plainco", name: "formatter", displayName: "Plain Formatter", categories: ["Formatters"], runs: true, tools: true },
      { publisher: "plainco", name: "extra-tool", displayName: "Plain Extra Tool", categories: ["Other"], runs: true },
    ];

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** An entry for VS Code's list of installed extensions (extensions/extensions.json). */
function installedEntry(id, version, folder) {
  return {
    identifier: { id },
    version,
    location: { $mid: 1, path: join(extensionsDir, folder), scheme: "file" },
    relativeLocation: folder,
    metadata: { installedTimestamp: Date.now(), source: "vsix", pinned: false },
  };
}

// 1. A fresh profile, project and extensions folder.
rmSync(profile, { recursive: true, force: true });
writeJson(join(userData, "User", "settings.json"), userSettings);
writeJson(join(project, ".vscode", "settings.json"), workspaceSettings);
writeFileSync(join(project, "lab.c"), "// A made-up lab file\nint main(void) { return 0; }\n");
if (!packaged) {
  writeJson(join(trustProject, ".vscode", "settings.json"), hostileFolderSettings);
  writeFileSync(join(trustProject, "lab.c"), "// A made-up lab file\nint main(void) { return 0; }\n");
  writeJson(join(profile, "tu", "User", "settings.json"), trustSettingsOn); // user data for the "untrusted" phase
  writeJson(join(profile, "tt", "User", "settings.json"), quietSettings); // user data for the "trusted" phase (trust is off)
}

const entries = [];
for (const fake of fakes) {
  const folder = `${fake.publisher}.${fake.name}-1.0.0`;
  const manifest = {
    name: fake.name,
    publisher: fake.publisher,
    displayName: fake.displayName,
    description: "A made-up extension for AI LockDown's tests.",
    version: "1.0.0",
    engines: { vscode: "^1.90.0" },
    categories: fake.categories,
    activationEvents: fake.runs ? ["onStartupFinished"] : [],
    // Every fake has code, so VS Code's extension host lists it. (An extension with no "main"
    // runs nowhere, so the extension host never sees it and no extension can list or block it.)
    main: "./extension.js",
    contributes: fake.tools
      ? { languageModelTools: [{ name: "plain_format", displayName: "Format", modelDescription: "Formats a file.", inputSchema: { type: "object" } }] }
      : {},
  };
  writeJson(join(extensionsDir, folder, "package.json"), manifest);
  writeFileSync(join(extensionsDir, folder, "extension.js"), "exports.activate = () => {};\nexports.deactivate = () => {};\n");
  entries.push(installedEntry(`${fake.publisher}.${fake.name}`, "1.0.0", folder));
}

let developmentPath = root;
let testsPath = join(root, "out", "test", "vscode", "suite.js");
if (packaged) {
  // Unzip the .vsix for the current version into the test profile (a .vsix is a zip file
  // with the extension in its "extension" folder). Nothing is sent to the Marketplace.
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const vsix = join(root, `ailockdown-${version}.vsix`);
  if (!existsSync(vsix)) {
    console.error(`ailockdown-${version}.vsix wasn't found. Run \`npm run package\` first.`);
    process.exit(1);
  }
  const unzipped = join(profile, "unzipped");
  execFileSync("/usr/bin/unzip", ["-q", vsix, "-d", unzipped]);
  const folder = `toarjungarg.ailockdown-${version}`;
  mkdirSync(extensionsDir, { recursive: true });
  renameSync(join(unzipped, "extension"), join(extensionsDir, folder));
  entries.push(installedEntry("toarjungarg.ailockdown", version, folder));
  // VS Code only runs a test script next to a development extension, so give it an empty one.
  developmentPath = join(profile, "empty-extension");
  writeJson(join(developmentPath, "package.json"), { name: "empty", publisher: "test", version: "0.0.1", engines: { vscode: "*" } });
  testsPath = join(root, "out", "test", "vscode", "smoke.js");
}
writeJson(join(extensionsDir, "extensions.json"), entries);

// 2. Launch VS Code once per phase and collect the results.
// `spec` changes what a phase opens: the folder, VS Code's user data, the extensions folder, the
// test file, and whether Workspace Trust is switched off. Left out, a phase uses the main profile.
function launch(phase, spec = {}) {
  const resultsFile = join(profile, `results-${phase}.json`);
  rmSync(resultsFile, { force: true });
  const args = [
    spec.project ?? project,
    `--extensionDevelopmentPath=${developmentPath}`,
    `--extensionTestsPath=${spec.testsPath ?? testsPath}`,
    `--user-data-dir=${spec.userData ?? userData}`,
    `--extensions-dir=${spec.extensionsDir ?? extensionsDir}`,
    ...(spec.trustOff === false ? [] : ["--disable-workspace-trust"]),
    "--disable-telemetry",
    "--disable-updates",
    "--skip-welcome",
    "--skip-release-notes",
    "--new-window",
  ];
  console.log(`\nStarting VS Code (${phase})...`);
  return new Promise((resolve) => {
    const child = spawn(codeApp, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, AILOCKDOWN_TEST_PHASE: phase, AILOCKDOWN_TEST_RESULTS: resultsFile },
    });
    const lines = [];
    const collect = (chunk) => lines.push(...chunk.toString().split("\n"));
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(() => {
      console.error(`Timed out after ${LAUNCH_TIMEOUT_MS / 1000} seconds; stopping VS Code.`);
      child.kill();
    }, LAUNCH_TIMEOUT_MS);
    child.on("exit", () => {
      clearTimeout(timer);
      writeFileSync(join(profile, `vscode-output-${phase}.log`), lines.join("\n"));
      const results = existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, "utf8")) : [];
      for (const result of results) {
        console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.ok ? "" : `: ${result.detail}`}`);
      }
      if (results.length === 0) {
        console.error(`No results were written. VS Code's output is in ${join(profile, `vscode-output-${phase}.log`)}`);
      }
      resolve(results);
    });
  });
}

// The Workspace Trust phases open their own folder with their own user data and an empty extensions folder.
const trustTests = join(root, "out", "test", "vscode", "trust.js");
const phases = packaged
  ? [{ name: "packaged" }]
  : [
      { name: "main" },
      { name: "restart" },
      { name: "after" },
      { name: "untrusted", spec: { project: trustProject, userData: join(profile, "tu"), extensionsDir: join(profile, "te"), testsPath: trustTests, trustOff: false } },
      { name: "trusted", spec: { project: trustProject, userData: join(profile, "tt"), extensionsDir: join(profile, "te"), testsPath: trustTests, trustOff: true } },
    ];

// `--only=untrusted` runs just that phase (for trying one phase without the other four).
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);
const all = [];
for (const { name: phase, spec } of phases.filter((item) => only === undefined || item.name === only)) {
  const results = await launch(phase, spec);
  all.push(...(results.length === 0 ? [{ name: `${phase}: VS Code ran the tests`, ok: false }] : results));
}

// 3. After unlocking, the settings files must hold exactly what they held before.
const compare = (name, path, expected) => {
  let ok = false;
  try {
    ok = isDeepStrictEqual(JSON.parse(readFileSync(path, "utf8")), expected);
  } catch {
    ok = false;
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  all.push({ name, ok });
};
compare("user settings.json is exactly as it was before locking", join(userData, "User", "settings.json"), userSettings);
if (!packaged) {
  compare("workspace settings.json is exactly as it was before locking", join(project, ".vscode", "settings.json"), workspaceSettings);
}

const failed = all.filter((result) => !result.ok).length;
console.log(`\n${all.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
