import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { tag } from "../files/audio-file-format";
import { AudioStatus, SessionStatus } from "./audio-state";
import type { AudioRuntime } from "./audio-state";
import { streamView } from "./audio-stream";
import { mixesWithOthers } from "./session-control";
import type { SessionControl } from "./session-control";
import { CategoryOption, HARDWARE_OUTPUT, SessionProperty } from "./session-model";

const WORD_BYTES = 4;
const WIDE_BYTES = 8;
const OVERRIDE_SPEAKER = tag("spkr");
const SHOULD_RESUME = tag("irsm");
const Argument = { Property: 0, Size: 1, Data: 2 } as const;
const FULL_VOLUME = 1;
const FLAG_VALUES = 2;

type Scalar = "Float64" | "Float32" | "Uint32";
interface Context {
  readonly runtime: AudioRuntime;
  readonly control: SessionControl;
}
interface PropertySpec {
  readonly type: Scalar;
  readonly read?: (context: Context) => number | undefined;
  /** Returns an OSStatus. */
  readonly write?: (context: Context, value: number) => number;
}

const SIZES: Readonly<Record<Scalar, number>> = {
  Float64: WIDE_BYTES,
  Float32: WORD_BYTES,
  Uint32: WORD_BYTES,
};
/** Properties whose changes a browser tab can never cause, so listeners may exist but never fire. */
export const LISTENABLE: ReadonlySet<number> = new Set([
  SessionProperty.RouteChange,
  SessionProperty.ServerDied,
  SessionProperty.InputAvailable,
  SessionProperty.InputChannels,
  SessionProperty.OutputChannels,
  SessionProperty.OutputVolume,
  SessionProperty.InputSources,
  SessionProperty.OutputDestinations,
  SessionProperty.InputGainAvailable,
  SessionProperty.InputGain,
]);

function flagged(bit: number): PropertySpec {
  return {
    type: "Uint32",
    read: ({ control }) => Number(!!(control.state.options & bit)),
    write: ({ control }, value) => {
      if (value >= FLAG_VALUES) return AudioStatus.Parameter;
      const { options } = control.state;
      return control.setOptions(value ? options | bit : options & ~bit);
    },
  };
}
const constant = (type: Scalar, value: number): PropertySpec => ({ type, read: () => value });
function object(create: (context: Context) => number | undefined): PropertySpec {
  return { type: "Uint32", read: create };
}

const SPECS = new Map<number, PropertySpec>([
  [
    SessionProperty.PreferredRate,
    {
      type: "Float64",
      read: ({ control }) => control.state.rate,
      write: ({ control }, value) => control.setPreferredRate(value),
    },
  ],
  [
    SessionProperty.PreferredDuration,
    {
      type: "Float32",
      read: ({ control }) => control.state.duration,
      write: ({ control }, value) => control.setPreferredDuration(value),
    },
  ],
  [
    SessionProperty.Category,
    {
      type: "Uint32",
      read: ({ control }) => control.state.category,
      write: ({ control }, value) => control.setCategory(value),
    },
  ],
  [
    SessionProperty.Mode,
    {
      type: "Uint32",
      read: ({ control }) => control.state.mode,
      write: ({ control }, value) => control.setMode(value),
    },
  ],
  [
    SessionProperty.CurrentRate,
    { type: "Float64", read: ({ control }) => control.hardware().rate },
  ],
  [
    SessionProperty.CurrentDuration,
    { type: "Float32", read: ({ control }) => control.state.duration },
  ],
  [SessionProperty.InputChannels, constant("Uint32", 0)],
  [
    SessionProperty.OutputChannels,
    { type: "Uint32", read: ({ control }) => control.hardware().channels },
  ],
  [SessionProperty.OutputVolume, constant("Float32", FULL_VOLUME)],
  [SessionProperty.InputLatency, constant("Float32", 0)],
  [
    SessionProperty.OutputLatency,
    { type: "Float32", read: ({ control }) => control.hardware().latency },
  ],
  [SessionProperty.OtherAudioPlaying, constant("Uint32", 0)],
  [SessionProperty.InputAvailable, constant("Uint32", 0)],
  [SessionProperty.InputGainAvailable, constant("Uint32", 0)],
  [SessionProperty.InputGain, constant("Float32", 0)],
  [
    SessionProperty.OverrideRoute,
    {
      type: "Uint32",
      write: (_, value) => (value === 0 || value === OVERRIDE_SPEAKER ? 0 : AudioStatus.Parameter),
    },
  ],
  [
    SessionProperty.InterruptionType,
    {
      type: "Uint32",
      read: ({ runtime }) => (runtime.session.resuming ? SHOULD_RESUME : undefined),
    },
  ],
  [
    SessionProperty.MixWithOthers,
    {
      ...flagged(CategoryOption.MixWithOthers),
      read: ({ runtime }) => Number(mixesWithOthers(runtime.session)),
    },
  ],
  [SessionProperty.Duck, flagged(CategoryOption.DuckOthers)],
  [SessionProperty.DefaultToSpeaker, flagged(CategoryOption.DefaultToSpeaker)],
  [SessionProperty.BluetoothInput, flagged(CategoryOption.AllowBluetooth)],
  [SessionProperty.Route, object(({ runtime }) => runtime.objects?.string(HARDWARE_OUTPUT))],
  [SessionProperty.RouteDescription, object(({ runtime }) => runtime.objects?.route())],
  [SessionProperty.InputSources, object(({ runtime }) => runtime.objects?.emptyArray())],
  [SessionProperty.OutputDestinations, object(({ runtime }) => runtime.objects?.emptyArray())],
]);

function readScalar(view: DataView, type: Scalar): number {
  switch (type) {
    case "Float64":
      return view.getFloat64(0, true);
    case "Float32":
      return view.getFloat32(0, true);
    case "Uint32":
      return view.getUint32(0, true);
  }
}
function writeScalar(view: DataView, type: Scalar, value: number): void {
  switch (type) {
    case "Float64":
      return view.setFloat64(0, value, true);
    case "Float32":
      return view.setFloat32(0, value, true);
    case "Uint32":
      return view.setUint32(0, value, true);
  }
}

/** The payload size AudioSessionGetPropertySize reports, or undefined for a property without one. */
export function sessionPropertySize(property: number): number | undefined {
  const spec = SPECS.get(property);
  return spec?.read ? SIZES[spec.type] : undefined;
}

export function getSessionProperty(
  runtime: AudioRuntime,
  control: SessionControl,
  args: GuestArguments,
): number {
  if (!runtime.session.ready) return SessionStatus.NotInitialized;
  const spec = SPECS.get(args(Argument.Property)),
    { cpu } = runtime;
  const size = args(Argument.Size),
    data = args(Argument.Data);
  if (!spec?.read) return SessionStatus.BadProperty;
  if (!size || !data) return AudioStatus.Parameter;
  const width = SIZES[spec.type];
  if (read32(cpu, size) < width) return SessionStatus.BadSize;
  const value = spec.read({ runtime, control });
  if (value === undefined) return SessionStatus.BadProperty;
  const bytes = new Uint8Array(width);
  writeScalar(streamView(bytes), spec.type, value);
  cpu.write(data, bytes);
  write32(cpu, size, width);
  return 0;
}

export function setSessionProperty(
  runtime: AudioRuntime,
  control: SessionControl,
  args: GuestArguments,
): number {
  if (!runtime.session.ready) return SessionStatus.NotInitialized;
  const spec = SPECS.get(args(Argument.Property));
  if (!spec?.write) return SessionStatus.BadProperty;
  const width = SIZES[spec.type];
  if (args(Argument.Size) !== width) return SessionStatus.BadSize;
  if (!args(Argument.Data)) return AudioStatus.Parameter;
  const value = readScalar(streamView(runtime.cpu.read(args(Argument.Data), width)), spec.type);
  return spec.write({ runtime, control }, value);
}
