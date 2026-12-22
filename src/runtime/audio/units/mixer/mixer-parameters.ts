import { write32 } from "../../../memory/guest-memory";
import { floatWord, f32 } from "../../../ios/libc/float-words";
import type { GuestArguments } from "../../../ios/objc/host";
import { AudioStatus } from "../audio-state";
import type { AudioRuntime } from "../audio-state";
import { UnitScope } from "../audio-unit-properties";
import { SPATIAL_MIXER } from "../components";
import { levelDecibels } from "./mixer-meter";
import type { MixerBus, MixerUnit, SpatialSettings } from "./mixer-state";

/** kAudioUnitErr_InvalidParameter. */
export const INVALID_PARAMETER = -10878;
const Argument = { Id: 1, Scope: 2, Element: 3, Value: 4 } as const;
const ON = 0.5;
const Multichannel = { Volume: 0, Enable: 1, Pan: 2 } as const;
const Spatial = {
  Azimuth: 0,
  Elevation: 1,
  Distance: 2,
  Gain: 3,
  Rate: 4,
  Enable: 5,
  Minimum: 6,
  Maximum: 7,
} as const;
/** k3DMixerParam_* that set how one input sounds. Reverb, occlusion and obstruction are absent. */
const SPATIAL_FIELDS = new Map<number, keyof SpatialSettings>([
  [Spatial.Azimuth, "azimuth"],
  [Spatial.Elevation, "elevation"],
  [Spatial.Distance, "distance"],
  [Spatial.Gain, "gain"],
  [Spatial.Rate, "rate"],
  [Spatial.Minimum, "minimum"],
  [Spatial.Maximum, "maximum"],
]);
/** kMultiChannelMixerParam_PreAveragePower and the other meters; the channel number is added. */
const METERS = [
  { first: 1000, side: "before", level: "power" },
  { first: 2000, side: "before", level: "peak" },
  { first: 3000, side: "after", level: "power" },
  { first: 4000, side: "after", level: "peak" },
] as const;

interface Parameter {
  get(): number;
  set?(value: number): void;
}

type Side = MixerUnit["output"] | MixerBus;
const enable = (side: Side): Parameter => ({
  get: () => Number(side.enabled),
  set: (value) => void (side.enabled = value >= ON),
});
const volume = (side: Side): Parameter => ({
  get: () => side.volume,
  set: (value) => void (side.volume = value),
});

function meter(side: Side, id: number): Parameter | undefined {
  for (const entry of METERS) {
    const channel = id - entry.first;
    if (channel >= 0 && channel < side.format.channels)
      return { get: () => levelDecibels(side[entry.side][entry.level][channel] ?? 0) };
  }
  return undefined;
}

function multichannel(side: Side, id: number): Parameter | undefined {
  if (id === Multichannel.Volume) return volume(side);
  if (id === Multichannel.Enable) return enable(side);
  if (id === Multichannel.Pan && "pan" in side)
    return {
      get: () => side.pan,
      set: (value) => {
        side.pan = value;
        side.levels = null;
      },
    };
  return meter(side, id);
}

function spatial(side: Side, id: number): Parameter | undefined {
  if (!("spatial" in side)) return id === Spatial.Gain ? volume(side) : undefined;
  if (id === Spatial.Enable) return enable(side);
  const field = SPATIAL_FIELDS.get(id),
    settings = side.spatial;
  return field && { get: () => settings[field], set: (value) => void (settings[field] = value) };
}

/** Finds the parameter the arguments name, or the OSStatus that says why there is none. */
function find(mixer: MixerUnit, args: GuestArguments): Parameter | number {
  const scope = args(Argument.Scope),
    element = args(Argument.Element);
  if (scope !== UnitScope.Input && scope !== UnitScope.Output) return AudioStatus.BadScope;
  const side =
    scope === UnitScope.Input ? mixer.buses[element] : element ? undefined : mixer.output;
  if (!side) return AudioStatus.BadElement;
  const id = args(Argument.Id);
  return (
    (mixer.kind === SPATIAL_MIXER ? spatial(side, id) : multichannel(side, id)) ?? INVALID_PARAMETER
  );
}

export function setParameter(mixer: MixerUnit, args: GuestArguments): number {
  const parameter = find(mixer, args);
  if (typeof parameter === "number") return parameter;
  const value = f32(args, Argument.Value);
  if (!parameter.set || !Number.isFinite(value)) return INVALID_PARAMETER;
  parameter.set(value);
  return 0;
}

export function getParameter(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  args: GuestArguments,
): number {
  const parameter = find(mixer, args),
    pointer = args(Argument.Value);
  if (typeof parameter === "number") return parameter;
  if (!pointer) return AudioStatus.Parameter;
  write32(runtime.cpu, pointer, floatWord(parameter.get()));
  return 0;
}
