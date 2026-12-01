import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTrophy, shapeFor, trophySeats } from "../src/scene/world/TrophyHall.js";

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
