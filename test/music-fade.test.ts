import assert from "node:assert/strict";
import test from "node:test";
import { fadeLevel, MUSIC_FADE_MS } from "../src/musicFade.js";

test("music fade levels interpolate linearly and stay clamped", () => {
  assert.ok(MUSIC_FADE_MS > 0);
  assert.equal(fadeLevel(0.5, 0, 0), 0.5);
  assert.equal(fadeLevel(0.5, 0, 0.5), 0.25);
  assert.equal(fadeLevel(0.5, 0, 1), 0);
  assert.equal(fadeLevel(0.2, 1, -1), 0.2);
  assert.equal(fadeLevel(0.2, 1, 2), 1);
});
