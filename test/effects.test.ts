import assert from "node:assert/strict";
import test from "node:test";
import { fireLevel } from "../src/scene/world/Campfire.js";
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
