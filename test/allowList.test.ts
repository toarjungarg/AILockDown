// Unit tests for the "extensions.allowed" logic: locking must block exactly the
// listed extensions, and unlocking must put the user's own value back.

import { test } from "node:test";
import assert from "node:assert/strict";
import { allowListBlocks, mergeBlocks, planAllowList, restoreAllowList } from "../src/core/allowList";

test("allow list: with no value set, locking writes allow-everything plus the blocks", () => {
  const change = planAllowList(undefined, ["robo.agent", "ghostco"]);
  assert.deepEqual(change.written, { "*": true, "robo.agent": false, ghostco: false });
  assert.equal(change.had, false);
  assert.equal(change.addedWildcard, true);
  assert.deepEqual(change.added, ["robo.agent", "ghostco"]);
});

test("allow list: an unlock with nothing changed removes the setting again", () => {
  const change = planAllowList(undefined, ["robo.agent"]);
  assert.deepEqual(restoreAllowList(change, { ...change.written }), { action: "restore", value: undefined });
});

test("allow list: the user's own list is kept and their exact value comes back", () => {
  const own = { "*": true, "Formatter.Pretty": true, "robo.agent": true };
  const change = planAllowList(own, ["robo.agent", "ghostco"]);
  assert.deepEqual(change.written, { "*": true, "formatter.pretty": true, "robo.agent": false, ghostco: false });
  assert.equal(change.addedWildcard, false);
  const back = restoreAllowList(change, change.written);
  assert.equal(back.action, "restore");
  assert.deepEqual(back.value, own);
});

test("allow list: a user allow-list (no wildcard) gets blocks added but no wildcard", () => {
  const own = { "formatter.pretty": true, "robo.agent": true };
  const change = planAllowList(own, ["robo.agent"]);
  assert.deepEqual(change.written, { "formatter.pretty": true, "robo.agent": false });
  assert.equal(change.addedWildcard, false);
});

test("allow list: entries the user already blocked aren't counted as AI LockDown's", () => {
  const change = planAllowList({ "*": true, "robo.agent": false }, ["robo.agent", "ghostco"]);
  assert.deepEqual(change.added, ["ghostco"]);
});

test("allow list: the user's edits during a lock survive the unlock", () => {
  const change = planAllowList(undefined, ["robo.agent", "ghostco"]);
  const edited = { ...change.written, "new.thing": true };
  const back = restoreAllowList(change, edited);
  assert.equal(back.action, "partial");
  assert.deepEqual(back.value, { "*": true, "new.thing": true });
});

test("allow list: if only AI LockDown's wildcard is left, the setting is removed", () => {
  const change = planAllowList(undefined, ["robo.agent"]);
  // The user took AI LockDown's block out during the lock, leaving just "*": true.
  assert.deepEqual(restoreAllowList(change, { "*": true }), { action: "partial", value: undefined });
  // A block the user added during the lock stays.
  const back = restoreAllowList(change, { "*": true, "robo.agent": false, "extra.one": false });
  assert.deepEqual(back, { action: "partial", value: { "*": true, "extra.one": false } });
});

test("allow list: an entry the user had before the lock gets its old value back on a partial restore", () => {
  const own = { "*": true, "robo.agent": "stable" };
  const change = planAllowList(own, ["robo.agent"]);
  const back = restoreAllowList(change, { ...change.written, "new.thing": true });
  assert.deepEqual(back.value, { "*": true, "robo.agent": "stable", "new.thing": true });
});

test("allow list: a replaced value (not an object) is left alone on unlock", () => {
  const change = planAllowList(undefined, ["robo.agent"]);
  assert.deepEqual(restoreAllowList(change, "*"), { action: "skip" });
});

test("allow list: merging puts back blocks the user removed, and never drops the wildcard", () => {
  const change = planAllowList(undefined, ["robo.agent", "ghostco"]);
  const merged = mergeBlocks(change, { "robo.agent": true }, ["robo.agent", "ghostco"]);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.value, { "*": true, "robo.agent": false, ghostco: false });
  assert.deepEqual(merged.change.written, merged.value);
});

test("allow list: merging after the setting was deleted starts from allow-everything", () => {
  const change = planAllowList({ "formatter.pretty": true }, ["robo.agent"]);
  const merged = mergeBlocks(change, undefined, ["robo.agent"]);
  assert.deepEqual(merged.value, { "*": true, "robo.agent": false });
  assert.equal(merged.change.addedWildcard, true);
});

test("allow list: merging adds newly found extensions and records them", () => {
  const change = planAllowList(undefined, ["robo.agent"]);
  const merged = mergeBlocks(change, change.written, ["robo.agent", "new.bot"]);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.change.added, ["robo.agent", "new.bot"]);
  const back = restoreAllowList(merged.change, merged.value);
  assert.deepEqual(back, { action: "restore", value: undefined });
});

test("allow list: merging with nothing to do reports no change", () => {
  const change = planAllowList(undefined, ["robo.agent"]);
  assert.equal(mergeBlocks(change, { ...change.written, "other.one": true }, ["robo.agent"]).changed, false);
});

test("allow list: blocking checks the extension, then its publisher, then the wildcard (like VS Code)", () => {
  const value = { "*": true, ghostco: false, "ghostco.keeper": true, "robo.agent": false };
  assert.equal(allowListBlocks(value, "robo.agent"), true);
  assert.equal(allowListBlocks(value, "ghostco.writer"), true);
  assert.equal(allowListBlocks(value, "ghostco.keeper"), false);
  assert.equal(allowListBlocks(value, "formatter.pretty"), false);
  assert.equal(allowListBlocks({ "formatter.pretty": true }, "other.thing"), true);
  assert.equal(allowListBlocks({ "*": true }, "anything.at-all"), false);
  assert.equal(allowListBlocks(undefined, "anything.at-all"), false);
  assert.equal(allowListBlocks({ "*": true, "ROBO.Agent": false }, "robo.agent"), true);
});
