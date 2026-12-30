import assert from "node:assert/strict";
import test from "node:test";
import { pomodoroIntervalMs } from "../src/usePomodoro.js";

test("Pomodoro avoids frequent updates when idle or paused", () => {
  assert.equal(pomodoroIntervalMs(null), null);
  assert.equal(pomodoroIntervalMs({ segmentStartedAt: null }), 20_000);
  assert.equal(pomodoroIntervalMs({ segmentStartedAt: 0 }), 250);
});
