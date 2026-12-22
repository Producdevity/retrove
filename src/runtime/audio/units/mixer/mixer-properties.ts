import { streamView, streamAtRate, parseStream, STREAM_BYTES } from "../audio-stream";
import { AudioStatus } from "../audio-state";
import type { AudioRuntime } from "../audio-state";
import { UnitProperty, UnitScope } from "../audio-unit-properties";
import { SPATIAL_MIXER } from "../components";
import { setInputSource } from "../connections";
import { matrixLevels } from "./mixer-gains";
import { Algorithm, newBus, resetBus } from "./mixer-state";
import type { MixerBus, MixerUnit } from "./mixer-state";

const Property = {
  Rate: 2,
  Buses: 11,
  Algorithm: 3000,
  RenderingFlags: 3003,
  Levels: 3006,
  Metering: 3007,
  Distance: 3010,
  Curve: 3013,
} as const;
const WORD_BYTES = 4;
const RATE_BYTES = 8;
const CONNECTION_BYTES = 12;
const DISTANCE_BYTES = 12;
const CALLBACK_BYTES = 8;
const REF_AT = 4;
const FAR_AT = 4;
const ATTENUATION_AT = 8;
const MAX_BUSES = 1024;
const MIN_FRAMES = 1;
const MAX_FRAMES = 16384;
const CURVES = 4;
const ALGORITHMS: readonly number[] = Object.values(Algorithm);

/** One property of a mixer element: its value as guest bytes, and how to change it. */
export interface MixerProperty {
  size: number;
  read(view: DataView): void;
  write?(view: DataView, size: number): number;
}
type Side = MixerUnit["output"] | MixerBus;

function wordProperty(get: () => number, set?: (value: number) => number): MixerProperty {
  return {
    size: WORD_BYTES,
    read: (view) => view.setUint32(0, get(), true),
    ...(set && { write: (view) => set(view.getUint32(0, true)) }),
  };
}

function setStream(side: Side, raw: Uint8Array): number {
  const format = parseStream(raw);
  if (!format) return AudioStatus.BadFormat;
  side.raw = raw;
  side.format = format;
  if ("source" in side) resetBus(side);
  return 0;
}

function sideProperty(side: Side, id: number): MixerProperty | undefined {
  switch (id) {
    case UnitProperty.Stream:
      return {
        size: STREAM_BYTES,
        read: (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength).set(side.raw),
        write: (view) =>
          setStream(side, new Uint8Array(view.buffer, view.byteOffset, STREAM_BYTES).slice()),
      };
    case Property.Rate:
      return {
        size: RATE_BYTES,
        read: (view) => view.setFloat64(0, side.format.rate, true),
        write: (view) => setStream(side, streamAtRate(side.raw, view.getFloat64(0, true))),
      };
    case Property.Metering:
      return wordProperty(
        () => Number(side.metering),
        (value) => {
          side.metering = value !== 0;
          return 0;
        },
      );
    default:
      return undefined;
  }
}

function sourceProperty(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  element: number,
  id: number,
): MixerProperty | undefined {
  const source = mixer.buses[element]?.source;
  if (id === UnitProperty.Callback)
    return {
      size: CALLBACK_BYTES,
      read: (view) => {
        if (!source || !("proc" in source)) return;
        view.setUint32(0, source.proc, true);
        view.setUint32(REF_AT, source.ref, true);
      },
      write: (view) => {
        const proc = view.getUint32(0, true),
          ref = view.getUint32(REF_AT, true);
        return setInputSource(runtime, mixer.id, element, proc ? { proc, ref } : null);
      },
    };
  if (id === UnitProperty.Connection) return connectionProperty(runtime, mixer.id);
  return undefined;
}

/** kAudioUnitProperty_MakeConnection: an AudioUnitConnection that names the source and the input. */
function connectionProperty(runtime: AudioRuntime, id: number): MixerProperty {
  return {
    size: CONNECTION_BYTES,
    read: () => undefined,
    write: (view) => {
      const unit = view.getUint32(0, true),
        bus = view.getUint32(WORD_BYTES, true),
        element = view.getUint32(WORD_BYTES + WORD_BYTES, true);
      return setInputSource(runtime, id, element, unit ? { unit, bus } : null);
    },
  };
}

function levelsProperty(mixer: MixerUnit, bus: MixerBus): MixerProperty {
  const outputs = mixer.output.format.channels,
    count = bus.format.channels * outputs;
  return {
    size: count * WORD_BYTES,
    read: (view) => {
      for (const [index, level] of matrixLevels(bus, outputs).entries())
        view.setFloat32(index * WORD_BYTES, level, true);
    },
    write: (view) => {
      bus.levels = Float32Array.from({ length: count }, (_, index) =>
        view.getFloat32(index * WORD_BYTES, true),
      );
      return 0;
    },
  };
}

function choice(values: (value: number) => boolean, apply: (value: number) => void) {
  return (value: number): number => {
    if (!values(value)) return AudioStatus.BadSize;
    apply(value);
    return 0;
  };
}

function spatialProperty({ spatial }: MixerBus, id: number): MixerProperty | undefined {
  switch (id) {
    case Property.Algorithm:
      return wordProperty(
        () => spatial.algorithm,
        choice(
          (value) => ALGORITHMS.includes(value),
          (value) => (spatial.algorithm = value),
        ),
      );
    case Property.RenderingFlags:
      return wordProperty(
        () => spatial.flags,
        choice(
          () => true,
          (value) => (spatial.flags = value),
        ),
      );
    case Property.Curve:
      return wordProperty(
        () => spatial.curve,
        choice(
          (value) => value < CURVES,
          (value) => (spatial.curve = value),
        ),
      );
    case Property.Distance:
      return {
        size: DISTANCE_BYTES,
        read: (view) => {
          view.setFloat32(0, spatial.reference, true);
          view.setFloat32(FAR_AT, spatial.farthest, true);
          view.setFloat32(ATTENUATION_AT, spatial.attenuation, true);
        },
        write: (view) => {
          spatial.reference = view.getFloat32(0, true);
          spatial.farthest = view.getFloat32(FAR_AT, true);
          spatial.attenuation = view.getFloat32(ATTENUATION_AT, true);
          return 0;
        },
      };
    default:
      return undefined;
  }
}

function setBusCount(mixer: MixerUnit, count: number): number {
  if (!count || count > MAX_BUSES) return AudioStatus.BadSize;
  mixer.buses.length = Math.min(count, mixer.buses.length);
  while (mixer.buses.length < count) mixer.buses.push(newBus());
  return 0;
}

function globalProperty(mixer: MixerUnit, id: number): MixerProperty | undefined {
  if (id === UnitProperty.Frames)
    return wordProperty(
      () => mixer.maximum,
      (frames) => {
        if (mixer.initialized) return AudioStatus.ReadOnlyWhileInitialized;
        if (frames < MIN_FRAMES || frames > MAX_FRAMES) return AudioStatus.BadSize;
        mixer.maximum = frames;
        return 0;
      },
    );
  if (id === UnitProperty.LastError)
    return wordProperty(() => {
      const error = mixer.lastError;
      mixer.lastError = 0;
      return error;
    });
  return undefined;
}

function inputProperty(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  element: number,
  id: number,
): MixerProperty | number {
  const bus = mixer.buses[element];
  if (!bus) return AudioStatus.BadElement;
  const own =
    mixer.kind === SPATIAL_MIXER
      ? spatialProperty(bus, id)
      : id === Property.Levels
        ? levelsProperty(mixer, bus)
        : undefined;
  return (
    own ??
    sideProperty(bus, id) ??
    sourceProperty(runtime, mixer, element, id) ??
    AudioStatus.InvalidProperty
  );
}

/** Finds the property `id` of one mixer element, or the OSStatus that says why there is none. */
export function mixerProperty(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  id: number,
  scope: number,
  element: number,
): MixerProperty | number {
  if (id === Property.Buses && (scope === UnitScope.Input || scope === UnitScope.Output)) {
    if (scope === UnitScope.Output) return wordProperty(() => 1);
    return wordProperty(
      () => mixer.buses.length,
      (count) => setBusCount(mixer, count),
    );
  }
  if (scope === UnitScope.Input) return inputProperty(runtime, mixer, element, id);
  if (scope === UnitScope.Output)
    return element === 0
      ? (sideProperty(mixer.output, id) ?? AudioStatus.InvalidProperty)
      : AudioStatus.BadElement;
  return globalProperty(mixer, id) ?? (scope ? AudioStatus.BadScope : AudioStatus.InvalidProperty);
}

export const propertyView = (size: number): DataView => streamView(new Uint8Array(size));
