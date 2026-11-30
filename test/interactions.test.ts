import assert from "node:assert/strict";
import test from "node:test";
import { SHAKE_DURATION, ballArc, shakeAngle } from "../src/scene/world/Interactions.js";

const start = { x: 0, y: 1.5, z: 0 };
const end = { x: 8, y: 0.14, z: -4 };

test("ball arc starts at start and ends at end", () => {
  const a = ballArc(start, end, 0);
  assert.deepEqual(a, start);
  const b = ballArc(start, end, 1);
  assert.ok(Math.abs(b.x - end.x) < 1e-9 && Math.abs(b.y - end.y) < 1e-9 && Math.abs(b.z - end.z) < 1e-9);
});

test("ball arc rises above both endpoints and bounces", () => {
  let peak = 0;
  for (let t = 0; t <= 1; t += 0.01) peak = Math.max(peak, ballArc(start, end, t).y);
  assert.ok(peak > start.y + 1);
  assert.ok(ballArc(start, end, 0.85).y > end.y);
});

test("shake decays to zero after its duration", () => {
  assert.equal(shakeAngle(SHAKE_DURATION), 0);
  assert.equal(shakeAngle(5), 0);
  assert.ok(Math.abs(shakeAngle(0.89)) < 0.01);
  let early = 0;
  for (let t = 0; t < 0.2; t += 0.005) early = Math.max(early, Math.abs(shakeAngle(t)));
  assert.ok(early > 0.15 && early <= 0.25);
});
