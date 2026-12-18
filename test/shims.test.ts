// Unit tests for the stand-in scripts that block terminal tools. The shell
// script is really run, from the project's workspace/unit-tmp folder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { BLOCKED_EXIT_CODE, isSafeCommandName, shimFiles } from "../src/core/shims";

const scratch = path.join(__dirname, "..", "..", "workspace", "unit-tmp");

test("shims: only plain command names become files", () => {
  assert.equal(isSafeCommandName("robo-agent"), true);
  assert.equal(isSafeCommandName("tool_2.0+x"), true);
  for (const name of ["", "../evil", "a/b", "a\\b", "-rf", ".hidden", "Robo", "a b", "x..y"]) {
    assert.equal(isSafeCommandName(name), false, name);
  }
  assert.deepEqual(shimFiles("../evil", "darwin"), []);
});

test("shims: one script on macOS and Linux, plus a .cmd file on Windows", () => {
  assert.deepEqual(shimFiles("robo-agent", "darwin").map((file) => file.name), ["robo-agent"]);
  assert.deepEqual(shimFiles("robo-agent", "win32").map((file) => file.name), ["robo-agent", "robo-agent.cmd"]);
  const cmd = shimFiles("robo-agent", "win32")[1].content;
  assert.match(cmd, /exit \/b 126/);
  assert.match(cmd, /\r\n/);
});

test("shims: the script stops with exit code 126 and says why", () => {
  if (process.platform === "win32") {
    return;
  }
  fs.mkdirSync(scratch, { recursive: true });
  const [file] = shimFiles("robo-agent", process.platform);
  const target = path.join(scratch, file.name);
  fs.writeFileSync(target, file.content);
  const result = spawnSync("/bin/sh", [target, "--ask", "anything"], { encoding: "utf8" });
  assert.equal(result.status, BLOCKED_EXIT_CODE);
  assert.match(result.stderr, /AI LockDown is on, so "robo-agent" is blocked/);
  assert.equal(result.stdout, "");
  fs.rmSync(target, { force: true });
});
