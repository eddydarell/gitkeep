import assert from "node:assert/strict";
import test from "node:test";
import { retainFrameSample, summarizeFrameSamples, type FrameSample } from "../src/scene/frameStats.js";

const sample = (at: number, intervalMs: number, renderMs: number): FrameSample => ({ at, intervalMs, renderMs });

test("frame stats summarize rolling samples with interpolated median and p95", () => {
  const samples = Array.from({ length: 20 }, (_, index) => sample(index * 10, index + 1, (index + 1) * 2));

  assert.deepEqual(summarizeFrameSamples(samples), {
    sampleCount: 20,
    frameIntervalMsMedian: 10.5,
    frameIntervalMsP95: 19.05,
    renderMsMedian: 21,
    renderMsP95: 38.1,
  });
});

test("frame stats report zeroes before the first render", () => {
  assert.deepEqual(summarizeFrameSamples([]), {
    sampleCount: 0,
    frameIntervalMsMedian: 0,
    frameIntervalMsP95: 0,
    renderMsMedian: 0,
    renderMsP95: 0,
  });
});

test("the rolling sample keeps only the latest five seconds", () => {
  const samples = [sample(0, 16, 2), sample(1000, 16, 2)];
  retainFrameSample(samples, sample(5001, 16, 3));

  assert.deepEqual(samples, [sample(1000, 16, 2), sample(5001, 16, 3)]);
});
