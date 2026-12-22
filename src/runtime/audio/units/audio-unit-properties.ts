import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { AudioStatus, withUnit } from "./audio-state";
import type { AudioRuntime, OutputUnit } from "./audio-state";
import { parseStream, STREAM_BYTES } from "./audio-stream";
import { setInputSource } from "./connections";

export const UnitProperty = {
  Connection: 1,
  Stream: 8,
  Frames: 14,
  LastError: 22,
  Callback: 23,
  IsRunning: 2001,
  IO: 2003,
} as const;
const Property = UnitProperty;
export const UnitScope = { Global: 0, Input: 1, Output: 2 } as const;
const Scope = UnitScope;
/** kAudioUnitErr_PropertyNotWritable. */
export const NOT_WRITABLE = -10865;
const Argument = { Id: 1, Scope: 2, Element: 3, Data: 4, Size: 5 } as const;
const WORD_BYTES = 4;
const CALLBACK_BYTES = 8;
const CONNECTION_BYTES = 12;
/** Properties with a value of one word in the global scope. */
const GLOBAL_WORDS = new Set<number>([Property.Frames, Property.LastError, Property.IsRunning]);
const MIN_FRAMES = 64;
const MAX_FRAMES = 16384;

export function propertySize(property: number, scope: number): number {
  if (GLOBAL_WORDS.has(property)) return scope === Scope.Global ? WORD_BYTES : AudioStatus.BadScope;
  switch (property) {
    case Property.Stream:
      return scope === Scope.Input || scope === Scope.Output ? STREAM_BYTES : AudioStatus.BadScope;
    case Property.Connection:
      return scope === Scope.Input ? CONNECTION_BYTES : AudioStatus.BadScope;
    case Property.Callback:
      return scope === Scope.Global || scope === Scope.Input
        ? CALLBACK_BYTES
        : AudioStatus.BadScope;
    case Property.IO:
      return scope === Scope.Output ? WORD_BYTES : AudioStatus.BadScope;
    default:
      return AudioStatus.InvalidProperty;
  }
}

function writeProperty(
  runtime: AudioRuntime,
  unit: OutputUnit,
  args: GuestArguments,
  size: number,
): number {
  const { cpu } = runtime;
  const property = args(Argument.Id),
    scope = args(Argument.Scope),
    pointer = args(Argument.Data);
  if (property === Property.IsRunning || property === Property.LastError) return NOT_WRITABLE;
  if (unit.work) return AudioStatus.ReadOnlyWhileInitialized;
  if (args(Argument.Size) !== size) return AudioStatus.BadSize;
  if (property === Property.Stream) {
    if (scope !== Scope.Input) return AudioStatus.BadScope;
    const raw = cpu.read(pointer, size),
      format = parseStream(raw);
    if (!format) return AudioStatus.BadFormat;
    unit.raw = raw;
    unit.format = format;
  } else if (property === Property.Callback) {
    const proc = read32(cpu, pointer);
    unit.source = proc ? { proc, ref: read32(cpu, pointer + WORD_BYTES) } : null;
  } else if (property === Property.Connection) {
    const source = read32(cpu, pointer),
      connection = { unit: source, bus: read32(cpu, pointer + WORD_BYTES) },
      element = read32(cpu, pointer + WORD_BYTES + WORD_BYTES);
    return setInputSource(runtime, args(0), element, source ? connection : null);
  } else if (property === Property.Frames) {
    const frames = read32(cpu, pointer);
    if (frames < MIN_FRAMES || frames > MAX_FRAMES) return AudioStatus.BadSize;
    unit.maximum = frames;
  } else if (read32(cpu, pointer) !== 1) return AudioStatus.BadSize;
  return 0;
}

function readProperty(
  runtime: AudioRuntime,
  unit: OutputUnit,
  args: GuestArguments,
  size: number,
): number {
  const { cpu } = runtime;
  const property = args(Argument.Id),
    pointer = args(Argument.Data),
    sizePointer = args(Argument.Size);
  if (read32(cpu, sizePointer) < size) return AudioStatus.BadSize;
  if (property === Property.Stream) cpu.write(pointer, unit.raw);
  else if (property === Property.Callback) {
    const callback = unit.source && "proc" in unit.source ? unit.source : null;
    write32(cpu, pointer, callback?.proc ?? 0);
    write32(cpu, pointer + WORD_BYTES, callback?.ref ?? 0);
  } else if (property === Property.LastError) {
    write32(cpu, pointer, unit.lastError);
    unit.lastError = 0;
  } else if (property === Property.Connection) return AudioStatus.InvalidProperty;
  else if (property === Property.Frames) write32(cpu, pointer, unit.maximum);
  else write32(cpu, pointer, property === Property.IsRunning ? Number(unit.started) : 1);
  write32(cpu, sizePointer, size);
  return 0;
}

export function unitProperty(runtime: AudioRuntime, args: GuestArguments, write: boolean): number {
  return withUnit(runtime, args, (unit) => {
    const property = args(Argument.Id),
      scope = args(Argument.Scope),
      pointer = args(Argument.Data);
    if (args(Argument.Element) !== 0) return AudioStatus.BadElement;
    if (!pointer || (!write && !args(Argument.Size))) return AudioStatus.Parameter;
    const size = propertySize(property, scope);
    if (size < 0) return size;
    return write
      ? writeProperty(runtime, unit, args, size)
      : readProperty(runtime, unit, args, size);
  });
}
