import assert from "node:assert/strict";
import test from "node:test";
import { balladOrFallback, balladSourceLabel, bubbleSchedule, fallbackBallad, normalizeBallad } from "../src/balladLogic.js";

test("short ballads loop to fill the minimum performance", () => {
  const { slots, duration } = bubbleSchedule(3, 50, 4, 1);
  assert.equal(slots[0].at, 1);
  assert.equal(slots[1].at, 5);
  assert.deepEqual(slots.slice(0, 4).map((s) => s.index), [0, 1, 2, 0]);
  assert.ok(duration >= 50);
  assert.equal(duration, slots[slots.length - 1].at + 4);
});

test("long ballads extend the performance past the minimum", () => {
  const { slots, duration } = bubbleSchedule(20, 50, 4, 1);
  assert.equal(slots.length, 20);
  assert.equal(duration, 81);
  assert.deepEqual(slots.map((s) => s.index), Array.from({ length: 20 }, (_, i) => i));
});

test("empty ballad schedules nothing", () => {
  assert.deepEqual(bubbleSchedule(0, 50), { slots: [], duration: 50 });
});

test("normalize trims lines and rejects empty ballads", () => {
  assert.equal(normalizeBallad({ lines: ["  ", 3] }), null);
  assert.equal(normalizeBallad(null), null);
  const ballad = normalizeBallad({ lines: [" a ", "b"], source: "ollama", model: "llama3", coverage: { since: 5, sessions: [{ title: "t", agent: "x", outcome: "ok" }] } });
  assert.deepEqual(ballad?.lines, ["a", "b"]);
  assert.equal(ballad?.source, "ollama");
  assert.equal(ballad?.coverage.sessions.length, 1);
});

test("fallback is used on failure, empty result and timeout", async () => {
  const fallback = fallbackBallad();
  assert.ok(fallback.lines.length >= 4);
  assert.deepEqual((await balladOrFallback(Promise.reject(new Error("x")), 50)).lines, fallback.lines);
  assert.deepEqual((await balladOrFallback(Promise.resolve({ lines: [], source: "template", coverage: { since: 0, sessions: [] } }), 50)).lines, fallback.lines);
  assert.deepEqual((await balladOrFallback(new Promise(() => undefined), 20)).lines, fallback.lines);
  const good = { lines: ["hi"], source: "template" as const, coverage: { since: 0, sessions: [] } };
  assert.deepEqual((await balladOrFallback(Promise.resolve(good), 50)).lines, ["hi"]);
});

test("source label", () => {
  assert.equal(balladSourceLabel({ source: "ollama", model: "llama3" }), "written by llama3 via Ollama");
  assert.equal(balladSourceLabel({ source: "template" }), "folk template");
});
