import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { AudioStatus, freeWhenIdle } from "../audio-state";
import type { AudioImport, AudioRuntime } from "../audio-state";
import { streamView } from "../audio-stream";
import { announceProperty, watchers } from "../audio-unit-extras";
import { NOT_WRITABLE } from "../audio-unit-properties";
import { getParameter, setParameter } from "./mixer-parameters";
import { mixerProperty, propertyView } from "./mixer-properties";
import { renderToGuest } from "./mixer-render";
import { resetBus } from "./mixer-state";
import type { MixerUnit } from "./mixer-state";

const Argument = { Id: 1, Scope: 2, Element: 3, Data: 4, Size: 5 } as const;
const Info = { Size: 4, Writable: 5 } as const;

type MixerCall = (mixer: MixerUnit, args: GuestArguments) => number | Promise<number>;

const propertyOf = (runtime: AudioRuntime, mixer: MixerUnit, args: GuestArguments) =>
  mixerProperty(runtime, mixer, args(Argument.Id), args(Argument.Scope), args(Argument.Element));

function setProperty(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  args: GuestArguments,
): number | Promise<number> {
  const property = propertyOf(runtime, mixer, args),
    id = args(Argument.Id),
    size = args(Argument.Size);
  if (typeof property === "number") return property;
  if (!property.write) return NOT_WRITABLE;
  if (size < property.size) return AudioStatus.BadSize;
  if (!args(Argument.Data)) return AudioStatus.Parameter;
  const status = property.write(
    streamView(runtime.cpu.read(args(Argument.Data), property.size)),
    size,
  );
  if (status || !mixer.listeners.some((entry) => entry.property === id)) return status;
  return announceProperty(runtime, mixer.id, id, args(Argument.Scope), args(Argument.Element)).then(
    () => 0,
  );
}

function getProperty(runtime: AudioRuntime, mixer: MixerUnit, args: GuestArguments): number {
  const { cpu } = runtime,
    property = propertyOf(runtime, mixer, args),
    pointer = args(Argument.Data),
    sizePointer = args(Argument.Size);
  if (typeof property === "number") return property;
  if (!pointer || !sizePointer) return AudioStatus.Parameter;
  if (read32(cpu, sizePointer) < property.size) return AudioStatus.BadSize;
  const view = propertyView(property.size);
  property.read(view);
  cpu.write(pointer, new Uint8Array(view.buffer));
  write32(cpu, sizePointer, property.size);
  return 0;
}

function propertyInfo(runtime: AudioRuntime, mixer: MixerUnit, args: GuestArguments): number {
  const property = propertyOf(runtime, mixer, args);
  if (typeof property === "number") return property;
  if (args(Info.Size)) write32(runtime.cpu, args(Info.Size), property.size);
  if (args(Info.Writable))
    runtime.cpu.write(args(Info.Writable), Uint8Array.of(Number(!!property.write)));
  return 0;
}

/** Gives back the guest memory of `mixer`. */
export function uninitializeMixer(runtime: AudioRuntime, mixer: MixerUnit): void {
  mixer.initialized = false;
  for (const holder of [mixer, ...mixer.buses]) {
    if (holder.block) freeWhenIdle(runtime, holder.block.address);
    holder.block = null;
  }
  for (const bus of mixer.buses) resetBus(bus);
}

function teardown(runtime: AudioRuntime, mixer: MixerUnit, remove: boolean): number {
  if (runtime.mixing.has(mixer)) return AudioStatus.Rendering;
  uninitializeMixer(runtime, mixer);
  if (remove) runtime.mixers.delete(mixer.id);
  return 0;
}

function mixerCalls(runtime: AudioRuntime): Record<string, MixerCall> {
  return {
    _AudioUnitSetProperty: (mixer, args) => setProperty(runtime, mixer, args),
    _AudioUnitGetProperty: (mixer, args) => getProperty(runtime, mixer, args),
    _AudioUnitGetPropertyInfo: (mixer, args) => propertyInfo(runtime, mixer, args),
    _AudioUnitSetParameter: setParameter,
    _AudioUnitGetParameter: (mixer, args) => getParameter(runtime, mixer, args),
    _AudioUnitInitialize: (mixer) => {
      mixer.initialized = true;
      return 0;
    },
    _AudioUnitUninitialize: (mixer) => teardown(runtime, mixer, false),
    _AudioComponentInstanceDispose: (mixer) => teardown(runtime, mixer, true),
    _AudioUnitReset: (mixer) => {
      for (const bus of mixer.buses) resetBus(bus);
      return 0;
    },
    _AudioUnitRender: (mixer, args) => renderToGuest(runtime, mixer, args),
    ...watchers,
  };
}

/** Sends the calls about a mixer to the mixer, and every other call to `calls`. */
export function withMixers(
  runtime: AudioRuntime,
  calls: Record<string, AudioImport>,
): Record<string, AudioImport> {
  const routed = { ...calls };
  for (const [name, mixerCall] of Object.entries(mixerCalls(runtime))) {
    const other = calls[name];
    if (!other) throw new Error("No audio unit call " + name);
    routed[name] = (args) => {
      const mixer = runtime.mixers.get(args(0));
      return mixer ? mixerCall(mixer, args) : other(args);
    };
  }
  return routed;
}
