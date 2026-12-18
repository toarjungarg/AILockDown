// Unit tests for the saved record of what a lock changed in a workspace's own settings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { planSetting } from "../src/core/settingsPlan";
import { parseWorkspaceRecord, serializeWorkspaceRecord, workspaceKey, workspaceRecordFileName } from "../src/core/workspaceRecord";

test("workspace record: it survives being saved and read again", () => {
  const record = { lockId: "abc", changes: [planSetting("editor.inlineSuggest.enabled", false, true), planSetting("x.y", 1, undefined)] };
  assert.deepEqual(parseWorkspaceRecord(serializeWorkspaceRecord(record)), record);
});

test("workspace record: damaged text is refused", () => {
  assert.equal(parseWorkspaceRecord("not json"), undefined);
  assert.equal(parseWorkspaceRecord("{}"), undefined);
  assert.equal(parseWorkspaceRecord(JSON.stringify({ lockId: "a", changes: [{ key: 1 }] })), undefined);
  assert.equal(parseWorkspaceRecord(JSON.stringify({ lockId: 5, changes: [] })), undefined);
});

test("workspace record: the key and file name stay the same for the same workspace", () => {
  assert.equal(workspaceKey(undefined, ["file:///b", "file:///a"]), workspaceKey(undefined, ["file:///a", "file:///b"]));
  assert.notEqual(workspaceKey("file:///w.code-workspace", ["file:///a"]), workspaceKey(undefined, ["file:///a"]));
  const name = workspaceRecordFileName(workspaceKey(undefined, ["file:///a"]));
  assert.equal(name, workspaceRecordFileName(workspaceKey(undefined, ["file:///a"])));
  assert.notEqual(name, workspaceRecordFileName(workspaceKey(undefined, ["file:///c"])));
  assert.match(name, /^workspace-[0-9a-f]+\.json$/);
});
