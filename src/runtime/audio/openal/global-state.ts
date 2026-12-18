import { doubleBits, floatBits, floatFromBits, writeDouble } from "../../ios/abi/scalars";
import { AL, ALError, DEFAULT_SPEED_OF_SOUND, DistanceModel, OpenALError } from "./constants";
import type { ALFunction, OpenALRuntime } from "./runtime";

/** The per-context values alGet* answers and alDistanceModel, alDopplerFactor and alSpeedOfSound set. */
export interface GlobalState {
  distanceModel: number;
  dopplerFactor: number;
  dopplerVelocity: number;
  speedOfSound: number;
}
export function defaultGlobals(): GlobalState {
  return {
    distanceModel: DistanceModel.InverseClamped,
    dopplerFactor: 1,
    dopplerVelocity: 1,
    speedOfSound: DEFAULT_SPEED_OF_SOUND,
  };
}
const DISTANCE_MODELS: ReadonlySet<number> = new Set(Object.values(DistanceModel));
type Encode<T extends number | bigint> = (value: number) => T;
type Write = (runtime: OpenALRuntime, pointer: number, value: number) => void;

function globalValue(state: GlobalState, name: number): number {
  switch (name) {
    case AL.DopplerFactor:
      return state.dopplerFactor;
    case AL.DopplerVelocity:
      return state.dopplerVelocity;
    case AL.SpeedOfSound:
      return state.speedOfSound;
    case AL.DistanceModel:
      return state.distanceModel;
    default:
      throw new OpenALError(ALError.InvalidEnum);
  }
}
function positive(value: number, allowZero: boolean): number {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0))
    throw new OpenALError(ALError.InvalidValue);
  return value;
}
function outputPointer(pointer: number): number {
  if (!pointer) throw new OpenALError(ALError.InvalidValue);
  return pointer;
}
const writeBoolean: Write = (runtime, pointer, value) =>
  runtime.host.write(pointer, Uint8Array.of(Number(value !== 0)));
const writeInteger: Write = (runtime, pointer, value) =>
  runtime.host.writeWord(pointer, Math.trunc(value));
const writeFloat: Write = (runtime, pointer, value) =>
  runtime.host.writeWord(pointer, floatBits(value));
const writeDouble64: Write = (runtime, pointer, value) =>
  writeDouble((address, word) => runtime.host.writeWord(address, word), pointer, value);

/** The alGet<Type> and alGet<Type>v pair for one value type. */
function getters<T extends number | bigint>(
  runtime: OpenALRuntime,
  type: string,
  encode: Encode<T>,
  write: Write,
): Record<string, ALFunction> {
  return {
    [`_alGet${type}`]: (args) => encode(globalValue(runtime.context.globals, args(0))),
    [`_alGet${type}v`]: (args) =>
      write(runtime, outputPointer(args(1)), globalValue(runtime.context.globals, args(0))),
  };
}

/** Capability switches, the distance model, Doppler settings and the alGet value queries. */
export function globalImports(runtime: OpenALRuntime): Record<string, ALFunction> {
  const globals = () => runtime.context.globals;
  const invalidCapability: ALFunction = () => {
    throw new OpenALError(ALError.InvalidEnum);
  };
  return {
    // OpenAL 1.1 defines no capabilities.
    _alEnable: invalidCapability,
    _alDisable: invalidCapability,
    _alIsEnabled: invalidCapability,
    _alDistanceModel: (args) => {
      if (!DISTANCE_MODELS.has(args(0))) throw new OpenALError(ALError.InvalidEnum);
      globals().distanceModel = args(0);
    },
    _alDopplerFactor: (args) => {
      globals().dopplerFactor = positive(floatFromBits(args(0)), true);
    },
    _alDopplerVelocity: (args) => {
      globals().dopplerVelocity = positive(floatFromBits(args(0)), true);
    },
    _alSpeedOfSound: (args) => {
      globals().speedOfSound = positive(floatFromBits(args(0)), false);
    },
    ...getters(runtime, "Boolean", (value) => Number(value !== 0), writeBoolean),
    ...getters(runtime, "Integer", (value) => Math.trunc(value) >>> 0, writeInteger),
    ...getters(runtime, "Float", floatBits, writeFloat),
    ...getters(runtime, "Double", doubleBits, writeDouble64),
  };
}
