import assert from "node:assert/strict";
import test from "node:test";
import { planGifts } from "../src/scene/world/GiftShower.js";
import { santaMotion } from "../src/scene/world/Greetings.js";

const seeded = (seed = 7) => {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
};

test("a gift shower has gifts of many sizes and colours around Santa", () => {
  const plans = planGifts(seeded(), 26, { x: 10, z: -4 });
  assert.equal(plans.length, 26);
  const sizes = plans.map((plan) => plan.size);
  assert.ok(Math.min(...sizes) >= 0.28 && Math.max(...sizes) <= 0.95);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) > 0.3, "sizes should differ clearly");
  assert.ok(new Set(plans.map((plan) => plan.variant)).size >= 3, "several wrapping colours");
  plans.forEach((plan) => assert.ok(Math.hypot(plan.x - 10, plan.z + 4) <= 5.5 + 1e-6));
});

test("gifts drift down slowly, like snow, and do not all start together", () => {
  const plans = planGifts(seeded(3), 40, { x: 0, z: 0 });
  plans.forEach((plan) => {
    assert.ok(plan.fall >= 1.6 && plan.fall <= 2.6);
    assert.ok(plan.height >= 5 && plan.height <= 8);
  });
  assert.ok(Math.max(...plans.map((plan) => plan.delay)) - Math.min(...plans.map((plan) => plan.delay)) > 0.5);
});

test("every gift is gone within a few seconds of appearing", () => {
  planGifts(seeded(11), 60, { x: 0, z: 0 }).forEach((plan) => {
    const total = plan.delay + plan.height / plan.fall + plan.rest + 0.45;
    assert.ok(total < 7.5, `a gift lived ${total.toFixed(1)}s`);
  });
});

test("Santa hops twice, twirls once and ends back on the ground", () => {
  assert.deepEqual(santaMotion(0.2), { lift: 0, twirl: 0 });
  assert.ok(santaMotion(1).lift > 0.2);
  assert.ok(santaMotion(2).lift > 0.3);
  const end = santaMotion(4);
  assert.equal(end.lift, 0);
  assert.ok(Math.abs(end.twirl - Math.PI * 2) < 1e-9);
});
