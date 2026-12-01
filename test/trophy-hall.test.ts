import assert from "node:assert/strict";
import { test } from "node:test";
import { bannerTarget, buildTrophy, buildTrophyBanner, shapeFor, trophySeats } from "../src/scene/world/TrophyHall.js";

test("trophy seats fill the outer ring then the raised inner ring without overlap", () => {
  const seats = trophySeats(15);
  assert.equal(seats.length, 15);
  assert.ok(seats.slice(10).every((seat) => seat.y > seats[0].y));
  const keys = new Set(seats.map((seat) => `${seat.x.toFixed(2)},${seat.z.toFixed(2)}`));
  assert.equal(keys.size, 15);
});

test("every category has a shape and builds a mesh group", () => {
  assert.equal(shapeFor("Agents"), "cup");
  assert.equal(shapeFor("Village"), "gem");
  assert.ok(buildTrophy("Spend", "gold").children.length >= 2);
  assert.ok(buildTrophy("Quirky", null).children.length >= 1);
});

test("banner targets scatter round the whole village rather than clustering", () => {
  const targets = Array.from({ length: 17 }, (_, index) => bannerTarget(index));
  const quadrants = new Set(targets.map((t) => `${Math.sign(t.x)}${Math.sign(t.z)}`));
  assert.equal(quadrants.size, 4);
  for (let a = 0; a < targets.length; a += 1) {
    for (let b = a + 1; b < targets.length; b += 1) {
      assert.ok(Math.hypot(targets[a].x - targets[b].x, targets[a].z - targets[b].z) > 1.5);
    }
  }
  assert.ok(buildTrophyBanner("Agents", "gold").children.length >= 3);
});
