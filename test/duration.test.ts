// Unit tests for timed-lock lengths and the countdown text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DURATION_CHOICES, MAX_LOCK_MINUTES, describeMinutes, endTime, formatRemaining, parseMinutes } from "../src/core/duration";

test("durations: lengths read like a person would say them", () => {
  assert.equal(describeMinutes(25), "25 minutes");
  assert.equal(describeMinutes(1), "1 minute");
  assert.equal(describeMinutes(60), "1 hour");
  assert.equal(describeMinutes(90), "1 hour 30 minutes");
  assert.equal(describeMinutes(180), "3 hours");
  assert.equal(describeMinutes(61), "1 hour 1 minute");
});

test("durations: the countdown is short", () => {
  assert.equal(formatRemaining(45_000), "45s");
  assert.equal(formatRemaining(0), "0s");
  assert.equal(formatRemaining(-5), "0s");
  assert.equal(formatRemaining(60_000), "1m");
  assert.equal(formatRemaining(12 * 60_000 - 1), "12m");
  assert.equal(formatRemaining(65 * 60_000), "1h 05m");
  assert.equal(formatRemaining(3 * 3_600_000), "3h 00m");
});

test("durations: typed lengths are understood", () => {
  assert.equal(parseMinutes("45"), 45);
  assert.equal(parseMinutes(" 45m "), 45);
  assert.equal(parseMinutes("45 minutes"), 45);
  assert.equal(parseMinutes("2h"), 120);
  assert.equal(parseMinutes("1.5h"), 90);
  assert.equal(parseMinutes("1h30m"), 90);
  assert.equal(parseMinutes("1h 30"), 90);
  assert.equal(parseMinutes("1:30"), 90);
  assert.equal(parseMinutes("24h"), MAX_LOCK_MINUTES);
});

test("durations: nonsense, zero and over a day are refused", () => {
  for (const text of ["", "abc", "0", "0m", "-5", "25h", "1:75", "1h-30m", "Infinity"]) {
    assert.equal(parseMinutes(text), undefined, text);
  }
});

test("durations: the offered choices are all valid lengths", () => {
  for (const minutes of DURATION_CHOICES) {
    assert.ok(minutes >= 1 && minutes <= MAX_LOCK_MINUTES);
  }
  assert.equal(endTime(1000, 2), 121_000);
});
