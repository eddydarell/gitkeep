export interface FrameSample {
  at: number;
  intervalMs: number;
  renderMs: number;
}

export function retainFrameSample(samples: FrameSample[], sample: FrameSample) {
  samples.push(sample);
  const cutoff = sample.at - 5000;
  while (samples.length && samples[0].at < cutoff) samples.shift();
}

function percentile(values: number[], fraction: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function summarizeFrameSamples(samples: FrameSample[]) {
  const intervals = samples.map((sample) => sample.intervalMs);
  const renderTimes = samples.map((sample) => sample.renderMs);
  return {
    sampleCount: samples.length,
    frameIntervalMsMedian: percentile(intervals, 0.5),
    frameIntervalMsP95: percentile(intervals, 0.95),
    renderMsMedian: percentile(renderTimes, 0.5),
    renderMsP95: percentile(renderTimes, 0.95),
  };
}
