import { canonicalUnitStream, parseStream } from "../audio-stream";
import type { OutputFormat } from "../audio-stream";
import { SPATIAL_MIXER } from "../components";
import type { RenderBlock } from "../render-block";

/** kAudioUnitProperty_MaximumFramesPerSlice of every iOS unit but RemoteIO (Technical Q&A QA1606). */
const DEFAULT_MAXIMUM_FRAMES = 1156;
const DEFAULT_BUSES = 8;
const DEFAULT_SPATIAL_BUSES = 64;
const MAX_ATTENUATION = 100;
const MAX_DISTANCE = 10000;
/** kSpatializationAlgorithm_* that this mixer renders. */
export const Algorithm = { EqualPowerPanning: 0, StereoPassThrough: 5 } as const;
/** k3DMixerRenderingFlags of each input. */
export const RenderingFlag = { DistanceAttenuation: 4, LinearAttenuation: 32 } as const;

/** Where an input gets its samples: a guest AURenderCallback or the output of another unit. */
export type InputSource =
  | { readonly proc: number; readonly ref: number }
  | { readonly unit: number; readonly bus: number };

/** Levels of the last render slice, by channel, while metering is on. */
export interface Meter {
  power: Float32Array;
  peak: Float32Array;
}
interface MixerSide {
  raw: Uint8Array;
  format: OutputFormat;
  /** Linear for the multichannel mixer; the output of the 3D mixer has decibels. */
  volume: number;
  enabled: boolean;
  metering: boolean;
  before: Meter;
  after: Meter;
}
export interface SpatialSettings {
  azimuth: number;
  elevation: number;
  distance: number;
  /** Decibels. */
  gain: number;
  rate: number;
  minimum: number;
  maximum: number;
  algorithm: number;
  flags: number;
  curve: number;
  reference: number;
  farthest: number;
  attenuation: number;
}
export interface MixerBus extends MixerSide {
  source: InputSource | null;
  pan: number;
  /** kAudioUnitProperty_MatrixLevels when the app set it, which then replaces the pan. */
  levels: Float32Array | null;
  spatial: SpatialSettings;
  /** Crosspoint gains at the end of the last slice, or null before the first one. */
  gains: Float32Array | null;
  target: Float32Array;
  block: RenderBlock | null;
  /** Input samples, starting with the `held` frames that the last slice did not use up. */
  input: Float32Array[];
  held: number;
  phase: number;
  samples: number;
}
export interface MixerUnit {
  readonly id: number;
  /** The component subtype. */
  readonly kind: number;
  buses: MixerBus[];
  output: MixerSide & { gain: number | null };
  maximum: number;
  initialized: boolean;
  rendering: boolean;
  samples: number;
  mix: Float32Array[];
  silent: boolean;
  block: RenderBlock | null;
  lastError: number;
  listeners: { property: number; proc: number; ref: number }[];
  notifies: { proc: number; ref: number }[];
}

function newMeter(): Meter {
  return { power: new Float32Array(0), peak: new Float32Array(0) };
}
function newSide(): MixerSide {
  const raw = canonicalUnitStream(),
    format = parseStream(raw);
  if (!format) throw new Error("Invalid default mixer stream format");
  return {
    raw,
    format,
    volume: 1,
    enabled: true,
    metering: false,
    before: newMeter(),
    after: newMeter(),
  };
}

export function newBus(): MixerBus {
  return {
    ...newSide(),
    source: null,
    pan: 0,
    levels: null,
    spatial: {
      azimuth: 0,
      elevation: 0,
      distance: 0,
      gain: 0,
      rate: 1,
      minimum: 0,
      maximum: 1,
      algorithm: 0,
      flags: RenderingFlag.DistanceAttenuation,
      curve: 0,
      reference: 1,
      farthest: MAX_DISTANCE,
      attenuation: MAX_ATTENUATION,
    },
    gains: null,
    target: new Float32Array(0),
    block: null,
    input: [],
    held: 0,
    phase: 0,
    samples: 0,
  };
}

export function newMixer(id: number, kind: number): MixerUnit {
  const count = kind === SPATIAL_MIXER ? DEFAULT_SPATIAL_BUSES : DEFAULT_BUSES;
  return {
    id,
    kind,
    buses: Array.from({ length: count }, newBus),
    // The 3D mixer's output gain is in decibels.
    output: { ...newSide(), volume: kind === SPATIAL_MIXER ? 0 : 1, gain: null },
    maximum: DEFAULT_MAXIMUM_FRAMES,
    initialized: false,
    rendering: false,
    samples: 0,
    mix: [],
    silent: true,
    block: null,
    lastError: 0,
    listeners: [],
    notifies: [],
  };
}

/** Forgets the samples kept between slices, so a restarted input does not continue the old sound. */
export function resetBus(bus: MixerBus): void {
  bus.held = 0;
  bus.phase = 0;
  bus.gains = null;
}
