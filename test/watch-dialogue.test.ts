import assert from "node:assert/strict";
import test from "node:test";
import { guardDialogue, type WatchReport } from "../src/scene/world/watchDialogue.js";

const report: WatchReport = {
  currentThreat: null,
  recentAttacks: [],
  underAttack: false,
  raining: false,
  snowy: false,
  wetness: 0,
  residents: 12,
  animals: 9,
  guards: 3,
};

test("patrol guards can report an active threat and the recent attack history", () => {
  assert.match(guardDialogue(() => 0, { ...report, currentThreat: "Emberwing", underAttack: true }), /holding the line against Emberwing/);
  assert.match(guardDialogue(() => 0, { ...report, recentAttacks: ["Emberwing", "Bramble"] }), /Emberwing.*Bramble/);
});

test("patrol guards describe the current weather and lingering puddles", () => {
  assert.match(guardDialogue(() => 0.3, { ...report, raining: true }), /rain.*puddles/i);
  assert.match(guardDialogue(() => 0.3, { ...report, snowy: true }), /snow/i);
  assert.match(guardDialogue(() => 0.3, { ...report, raining: false, wetness: 0.8 }), /rain has passed.*wet/i);
  assert.match(guardDialogue(() => 0.3, report), /clear skies/i);
});

test("patrol guards share current village population and watch stats", () => {
  assert.equal(guardDialogue(() => 0.5, report), "Watch report: 12 residents, 9 animals, and 3 guards on patrol.");
});

test("patrol guards have small-talk lines when there is no report to give", () => {
  const line = guardDialogue(() => 0.9, report);
  assert.ok(line.length > 0);
  assert.doesNotMatch(line, /Watch report|attacks on my watch/);
});
