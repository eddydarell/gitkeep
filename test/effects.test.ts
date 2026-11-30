import assert from "node:assert/strict";
import test from "node:test";
import { fireLevel } from "../src/scene/world/Campfire.js";
import { canLaunch, fireworkHeight } from "../src/scene/world/Fireworks.js";
import { rainbowOpacity } from "../src/scene/world/Rainbow.js";

test("rainbow ramps up, holds, ramps down, then ends", () => {
  assert.equal(rainbowOpacity(-1), 0);
  assert.equal(rainbowOpacity(0), 0);
  assert.ok(Math.abs(rainbowOpacity(3) - 0.5) < 1e-9);
  assert.equal(rainbowOpacity(6), 1);
  assert.equal(rainbowOpacity(40), 1);
  assert.ok(Math.abs(rainbowOpacity(70) - 0.5) < 1e-9);
  assert.equal(rainbowOpacity(74), 0);
  assert.equal(rainbowOpacity(500), 0);
});

test("fire level eases in at night", () => {
  const next = fireLevel(true, false, false, 0, 0.5);
  assert.ok(next > 0 && next < 1);
  assert.equal(fireLevel(true, false, false, 0.99, 5), 1);
});

test("fire goes out by day, in rain or under attack", () => {
  assert.ok(fireLevel(false, false, false, 1, 0.5) < 1);
  assert.ok(fireLevel(true, true, false, 0.5, 0.1) < 0.5);
  assert.ok(fireLevel(true, false, true, 0.5, 0.1) < 0.5);
  assert.equal(fireLevel(false, false, false, 0.05, 5), 0);
});

test("fireworks rise to 9 m in 0.8 s and are capped at three", () => {
  assert.equal(fireworkHeight(0), 0);
  assert.ok(Math.abs(fireworkHeight(0.8) - 9) < 1e-9);
  assert.ok(Math.abs(fireworkHeight(5) - 9) < 1e-9);
  assert.equal(canLaunch(2), true);
  assert.equal(canLaunch(3), false);
});
