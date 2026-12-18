// Unit tests for the saved lock state.

import { test } from "node:test";
import assert from "node:assert/strict";
import { planAllowList } from "../src/core/allowList";
import { planSetting } from "../src/core/settingsPlan";
import { type LockState, newLockId, parseState, sameVersion, serializeState, unlockedState } from "../src/core/state";

const lockedState = (): LockState => ({
  ...unlockedState(),
  locked: true,
  lockId: newLockId(),
  lockedAt: 1000,
  until: 5000,
  allowEarlyUnlock: false,
  reason: "timed",
  settings: [planSetting("editor.thing", false, true)],
  allowList: planAllowList(undefined, ["robo.agent"]),
  blocked: [{ id: "robo.agent", name: "Robo Agent", why: "list" }],
  installedBlocked: [{ id: "robo.agent", name: "Robo Agent" }],
  blockTerminal: true,
  extraCommands: ["my-tool"],
  updatedAt: 2000,
  updatedBy: "window-1",
});

test("state: a saved state reads back the same", () => {
  const state = lockedState();
  assert.deepEqual(parseState(serializeState(state)), state);
  assert.deepEqual(parseState(serializeState(unlockedState())), unlockedState());
});

test("state: damaged or unknown files are refused", () => {
  assert.equal(parseState(""), undefined);
  assert.equal(parseState("{"), undefined);
  assert.equal(parseState("null"), undefined);
  assert.equal(parseState("[]"), undefined);
  assert.equal(parseState(JSON.stringify({ ...lockedState(), version: 99 })), undefined);
  assert.equal(parseState(JSON.stringify({ ...lockedState(), locked: "yes" })), undefined);
  assert.equal(parseState(JSON.stringify({ ...lockedState(), until: "soon" })), undefined);
  assert.equal(parseState(JSON.stringify({ ...lockedState(), settings: [{ key: 1 }] })), undefined);
  assert.equal(parseState(JSON.stringify({ ...lockedState(), blocked: [{ id: "x", name: "x", why: "because" }] })), undefined);
  const noAllowList = { ...lockedState(), allowList: { had: false } };
  assert.equal(parseState(JSON.stringify(noAllowList)), undefined);
});

test("state: a version check spots changes from another window", () => {
  const state = lockedState();
  assert.equal(sameVersion(state, { ...state }), true);
  assert.equal(sameVersion(state, { ...state, updatedAt: 2001 }), false);
  assert.equal(sameVersion(state, { ...state, updatedBy: "window-2" }), false);
  assert.equal(sameVersion(state, { ...state, locked: false }), false);
});

test("state: lock IDs are new every time", () => {
  const ids = new Set(Array.from({ length: 50 }, () => newLockId()));
  assert.equal(ids.size, 50);
});
