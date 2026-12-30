import assert from "node:assert/strict";
import test from "node:test";
import { chronosReply } from "../src/chronosChat.js";
import type { SessionRecord } from "../src/pomodoro.js";

const now = new Date(2026, 4, 14, 12).getTime();
const session = (id: string, startedAt: number, focusMs: number, name = "Deep work"): SessionRecord => ({
  id, name, kind: "work", config: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 1, longBreakEvery: 4 },
  startedAt, endedAt: startedAt + focusMs, status: "completed", roundsPlanned: 1, roundsCompleted: 1,
  focusMs, interruptedFocusMs: 0, breakMs: 5 * 60_000, pausedMs: 0, phases: [], realmId: "r", realmName: "Realm", agents: [],
});

test("Chronos answers with saved period summaries and averages", () => {
  const records = [session("one", now - 86_400_000, 25 * 60_000), session("two", now - 2 * 86_400_000, 35 * 60_000, "Reading")];
  assert.match(chronosReply("How was my week?", records, now), /2 sessions, 2 completed, with 1h focus/);
  assert.match(chronosReply("What's my average focus?", records, now), /30m per saved session across 2 sessions/);
});

test("Chronos lists recent sessions and avoids inventing empty records", () => {
  const records = [session("one", now - 86_400_000, 25 * 60_000)];
  assert.match(chronosReply("Show my recent sessions", records, now), /Deep work \(Work\): 25m focus, completed/);
  assert.match(chronosReply("How many sessions?", [], now), /No saved Pomodoro sessions for all time yet/);
});
