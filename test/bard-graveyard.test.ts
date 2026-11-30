import assert from "node:assert/strict";
import test from "node:test";
import { firstBardDelay, listenerSpot, nextBardDelay, performanceLength } from "../src/scene/world/Bard.js";
import { graveCount, parseGraveStore } from "../src/scene/world/Graveyard.js";

test("bard delays stay in range", () => {
  assert.equal(nextBardDelay(() => 0), 180);
  assert.ok(nextBardDelay(() => 0.999) <= 300);
  assert.equal(firstBardDelay(() => 0), 60);
  assert.ok(firstBardDelay(() => 0.999) <= 90);
  assert.equal(performanceLength(() => 0), 50);
  assert.ok(performanceLength(() => 0.999) <= 80);
});

test("listeners stand in a half circle facing the centre side", () => {
  for (let i = 0; i < 5; i += 1) {
    const spot = listenerSpot({ x: 0, z: 0 }, { x: 10, z: 0 }, i, 5, 3);
    assert.ok(Math.abs(Math.hypot(spot.x, spot.z) - 3) < 1e-9);
    assert.ok(spot.x > 0);
  }
});

test("grave count is capped", () => {
  assert.equal(graveCount(3, 2), 5);
  assert.equal(graveCount(7, 5), 8);
  assert.equal(graveCount(-4, 0), 0);
  assert.equal(graveCount(Number.NaN, 1), 1);
});

test("grave store parsing tolerates bad JSON", () => {
  assert.deepEqual(parseGraveStore('{"a":2,"b":"x","c":-1}'), { a: 2 });
  assert.deepEqual(parseGraveStore("not json"), {});
  assert.deepEqual(parseGraveStore("[1,2]"), {});
  assert.deepEqual(parseGraveStore(null), {});
});
