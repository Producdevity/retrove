import { SPATIAL_MIXER } from "../components";
import { Algorithm, RenderingFlag } from "./mixer-state";
import type { MixerBus, SpatialSettings } from "./mixer-state";

const DECIBELS_PER_DECADE = 20;
const DECADE = 10;
const HALF_CIRCLE = 180;
const EIGHTH_OF_CIRCLE = 45;
const QUARTER_TURN = (EIGHTH_OF_CIRCLE * Math.PI) / HALF_CIRCLE;
const STEREO = 2;
const Curve = { Inverse: 2, Linear: 3 } as const;

export const decibels = (value: number): number => DECADE ** (value / DECIBELS_PER_DECADE);

/**
 * The gain at a distance: 1 up to the reference distance, the maximum attenuation from the
 * maximum distance on, and the chosen curve between them.
 */
export function distanceGain(settings: SpatialSettings): number {
  const { reference, farthest, distance, flags } = settings;
  if (!(flags & RenderingFlag.DistanceAttenuation) || !(reference > 0) || distance <= reference)
    return 1;
  const floor = decibels(-Math.abs(settings.attenuation));
  if (distance >= farthest) return floor;
  const along = (distance - reference) / (farthest - reference);
  if (settings.curve === Curve.Linear || flags & RenderingFlag.LinearAttenuation)
    return 1 - (1 - floor) * along;
  if (settings.curve === Curve.Inverse) return 1 / (1 + (1 / floor - 1) * along);
  return floor ** (Math.log(distance / reference) / Math.log(farthest / reference));
}

function spatialGains(bus: MixerBus, outputs: number, target: Float32Array): void {
  const { spatial } = bus,
    inputs = bus.format.channels;
  const level =
    decibels(spatial.gain) *
    Math.max(spatial.minimum, Math.min(spatial.maximum, distanceGain(spatial)));
  target.fill(0);
  if (inputs === 1 && outputs === STEREO && spatial.algorithm !== Algorithm.StereoPassThrough) {
    // A source at the listener has no direction, so it stays in the centre.
    const side = spatial.distance > 0 ? Math.sin((spatial.azimuth * Math.PI) / HALF_CIRCLE) : 0;
    target[0] = level * Math.cos((side + 1) * QUARTER_TURN);
    target[1] = level * Math.sin((side + 1) * QUARTER_TURN);
    return;
  }
  for (let input = 0; input < inputs; input++)
    for (let output = 0; output < outputs; output++)
      if (input === output || inputs === 1) target[input * outputs + output] = level;
      else if (outputs === 1) target[input] = level / inputs;
}

/** The crosspoint gains that kAudioUnitProperty_MatrixLevels reports: input channel by output channel. */
export function matrixLevels(bus: MixerBus, outputs: number): Float32Array {
  const inputs = bus.format.channels,
    levels = new Float32Array(inputs * outputs);
  if (bus.levels?.length === levels.length) return bus.levels;
  const pan = Math.max(-1, Math.min(1, bus.pan));
  // One channel pans with equal power; the channels of a stereo input are only balanced.
  const turn = (pan + 1) * QUARTER_TURN,
    sides =
      inputs === 1
        ? [Math.cos(turn), Math.sin(turn)]
        : [Math.min(1, 1 - pan), Math.min(1, 1 + pan)];
  for (let input = 0; input < inputs; input++)
    for (let output = 0; output < outputs; output++) {
      const at = input * outputs + output;
      if (outputs === 1) levels[at] = 1 / inputs;
      else if (input === output || inputs === 1) levels[at] = sides[output] ?? 1;
    }
  return levels;
}

/** Updates `bus.target` with the gains its parameters now ask for. */
export function updateTarget(kind: number, bus: MixerBus, outputs: number): void {
  const size = bus.format.channels * outputs;
  if (bus.target.length !== size) {
    bus.target = new Float32Array(size);
    bus.gains = null;
  }
  if (kind === SPATIAL_MIXER) {
    spatialGains(bus, outputs, bus.target);
    return;
  }
  const levels = matrixLevels(bus, outputs);
  for (let index = 0; index < size; index++) bus.target[index] = (levels[index] ?? 0) * bus.volume;
}
