import test from "node:test";
import assert from "node:assert/strict";
import { baseQuality, nextFrameTime, parseProfile, powerSourceFromBattery, QualityController } from "../src/quality.js";

test("auto selects power-aware targets and falls back to balanced", () => {
  assert.deepEqual(baseQuality("auto", "plugged-in"), { fps: 60, level: "high" });
  assert.deepEqual(baseQuality("auto", "battery"), { fps: 30, level: "low" });
  assert.deepEqual(baseQuality("auto", "unknown"), { fps: 30, level: "medium" });
});

test("manual profiles override the detected power source", () => {
  assert.deepEqual(baseQuality("performance", "battery"), { fps: 60, level: "high" });
  assert.deepEqual(baseQuality("battery", "plugged-in"), { fps: 30, level: "low" });
  assert.equal(parseProfile("bad data"), "auto");
});

test("ambiguous full-and-charging browser battery status uses Balanced", () => {
  assert.equal(powerSourceFromBattery(true, 1), "unknown");
  assert.equal(powerSourceFromBattery(true, 0.95), "plugged-in");
  assert.equal(powerSourceFromBattery(false, 0.95), "battery");
});

test("quality degrades only after sustained missed frames and recovers more slowly", () => {
  const controller = new QualityController("auto", "plugged-in");
  assert.equal(controller.settings.pixelRatio, 1.75);
  assert.equal(controller.sample(40), false);
  assert.equal(controller.sample(40), false);
  assert.equal(controller.sample(40), true);
  assert.equal(controller.settings.pixelRatio, 1.25);
  for (let i = 0; i < 5; i++) assert.equal(controller.sample(60), false);
  assert.equal(controller.sample(60), true);
  assert.equal(controller.settings.pixelRatio, 1.75);
});

test("frame cap stays near 30 FPS on a 59.94 Hz display", () => {
  let last = 1;
  let frames = 0;
  for (let tick = 1; tick <= 600; tick++) {
    const next = nextFrameTime(last, 1 + tick * (1000 / 59.94), 30);
    if (next !== null) { last = next; frames++; }
  }
  assert.ok(frames >= 295 && frames <= 305, `rendered ${frames} frames`);
});

test("frame cap handles slightly early frames without an extra render", () => {
  const next = nextFrameTime(100, 133.2, 30);
  assert.equal(next, 133.2);
  assert.equal(nextFrameTime(next!, 149.8, 30), null);
});

test("quality stays within profile bounds and ignores invalid samples", () => {
  const controller = new QualityController("battery", "unknown");
  for (let i = 0; i < 12; i++) controller.sample(30);
  assert.equal(controller.settings.pixelRatio, 1);
  assert.equal(controller.settings.shadows, false);
  assert.equal(controller.sample(NaN), false);
});
