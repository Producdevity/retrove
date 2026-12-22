import type { Meter } from "./mixer-state";

const DECIBELS_PER_DECADE = 20;
const SILENCE_DECIBELS = -120;

/** Records the mean power and the peak of `frames` samples of each channel, scaled by `gain`. */
export function measure(
  meter: Meter,
  data: readonly Float32Array[],
  first: number,
  frames: number,
  gain: number,
): void {
  if (meter.power.length !== data.length) {
    meter.power = new Float32Array(data.length);
    meter.peak = new Float32Array(data.length);
  }
  for (const [channel, samples] of data.entries()) {
    let sum = 0,
      peak = 0;
    for (let frame = first; frame < first + frames; frame++) {
      const level = Math.abs(samples[frame] ?? 0) * gain;
      sum += level * level;
      if (level > peak) peak = level;
    }
    meter.power[channel] = frames > 0 ? Math.sqrt(sum / frames) : 0;
    meter.peak[channel] = peak;
  }
}

export const levelDecibels = (level: number): number =>
  level > 0
    ? Math.max(SILENCE_DECIBELS, DECIBELS_PER_DECADE * Math.log10(level))
    : SILENCE_DECIBELS;
