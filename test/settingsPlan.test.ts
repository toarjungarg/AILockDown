// Unit tests for recording settings before a lock and putting them back after.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cloneJson, deepEqual } from "../src/core/equal";
import { drifted, planSetting, restartLast, restoreDecision, splitRestartSettings } from "../src/core/settingsPlan";

test("settings: an unset setting is removed again on unlock", () => {
  const change = planSetting("editor.thing", false, undefined);
  assert.deepEqual(change, { key: "editor.thing", locked: false, had: false });
  assert.deepEqual(restoreDecision(change, false), { action: "restore", value: undefined });
});

test("settings: a setting's own value comes back exactly", () => {
  const change = planSetting("robo.enable", { "*": false }, { "*": true, markdown: false });
  assert.deepEqual(restoreDecision(change, { "*": false }), { action: "restore", value: { "*": true, markdown: false } });
});

test("settings: a value changed during the lock is kept", () => {
  const change = planSetting("editor.thing", false, true);
  assert.deepEqual(restoreDecision(change, "something else"), { action: "skip" });
  assert.equal(drifted(change, true), true);
  assert.equal(drifted(change, false), false);
});

test("settings: the record is a copy, so later edits to the original don't change it", () => {
  const original = { a: [1, 2] };
  const change = planSetting("x.y", true, original);
  original.a.push(3);
  assert.deepEqual(change.previous, { a: [1, 2] });
});

test("deepEqual and cloneJson handle JSON values", () => {
  assert.equal(deepEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }), true);
  assert.equal(deepEqual({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(deepEqual([1, 2], [2, 1]), false);
  assert.equal(deepEqual(null, undefined), false);
  assert.equal(deepEqual("x", "x"), true);
  assert.equal(cloneJson(undefined), undefined);
  assert.deepEqual(cloneJson({ a: [1] }), { a: [1] });
});

test("settings: settings that restart the extension host are moved to the end", () => {
  const changes = [{ key: "a" }, { key: "restarts" }, { key: "b" }, { key: "also.restarts" }, { key: "c" }];
  const restartKeys = ["restarts", "also.restarts"];
  assert.deepEqual(restartLast(changes, restartKeys).map((item) => item.key), ["a", "b", "c", "restarts", "also.restarts"]);
  const split = splitRestartSettings(changes, restartKeys);
  assert.deepEqual(split.normal.map((item) => item.key), ["a", "b", "c"]);
  assert.deepEqual(split.restart.map((item) => item.key), ["restarts", "also.restarts"]);
  assert.deepEqual(restartLast(changes, []).map((item) => item.key), ["a", "restarts", "b", "also.restarts", "c"]);
  assert.deepEqual(restartLast([], restartKeys), []);
});
