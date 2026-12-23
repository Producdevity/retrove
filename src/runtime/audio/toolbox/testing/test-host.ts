import { expect } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { audioFiles } from "../../files/audio-file";
import { readDescription, streamDescription, tag } from "../../files/audio-file-format";
import type { StreamFormat } from "../../files/audio-file-format";
import { extendedAudioFiles } from "../../files/extended-file";
import type { AudioFileRecord } from "../../files/types";
import { pumpedThreads } from "../../testing/pumped-threads";
import { audioQueues } from "../../queue/audio-queue";
import { audioImports } from "../../units/audio";
import type { ToolboxFunctions, ToolboxHost } from "../host";
import { audioToolbox } from "../imports";
import { fakeContext } from "./audio-context";
import { fakeCoreFoundation } from "./core-foundation";
import { memoryDisk } from "./disk";

const MEMORY = 1 << 23;

export type GuestProc = (...args: number[]) => number | Promise<number> | void | Promise<void>;

/** The audio functions of the runtime over real memory, with guest functions written in JavaScript. */
export function toolboxGuest(extra: ToolboxFunctions = {}, currentThread?: () => number) {
  const memory = new Uint8Array(MEMORY),
    view = new DataView(memory.buffer),
    live = new Set<number>(),
    procs = new Map<number, GuestProc>(),
    warnings: string[] = [];
  let next = 0x10000;
  const cpu: GuestMemory = {
    read: (at, size) => memory.slice(at, at + size),
    write: (at, bytes) => memory.set(bytes, at),
  };
  const alloc = (bytes: number): number => {
    const at = next;
    next += (Math.max(1, bytes) + 31) & ~15;
    live.add(at);
    return at;
  };
  const heap = {
    alloc,
    zero: alloc,
    free: (at: number) => expect(live.delete(at), "freed once").toBe(true),
    text: (value: string) => bytes(new TextEncoder().encode(`${value}\0`)),
  };
  const bytes = (value: Uint8Array): number => {
    const at = alloc(value.length);
    cpu.write(at, value);
    return at;
  };
  const words = (...values: number[]): number =>
    bytes(new Uint8Array(Uint32Array.from(values, (value) => value >>> 0).buffer));
  const context = fakeContext(),
    disk = memoryDisk(cpu, heap, (at) => readString(cpu, at)),
    cf = fakeCoreFoundation(cpu, heap);
  const callGuest = async (entry: number, args: readonly number[]) =>
    Number((await procs.get(entry)?.(...args)) ?? 0);
  const threads = pumpedThreads(currentThread),
    audio = audioImports(cpu, heap, callGuest, () => context.audio, threads),
    queues = audioQueues(cpu, heap, callGuest, () => context.audio, threads),
    files = new Map<number, AudioFileRecord>(),
    extended = extendedAudioFiles(cpu, disk.io);
  const functions = new Map<string, (args: GuestArguments) => unknown>();
  const invoke = async (name: string, args: readonly number[]) => {
    const found = functions.get(name);
    if (!found) throw new Error(`no function ${name}`);
    return found((index) => (args[index] ?? 0) >>> 0);
  };
  const proc = (run: GuestProc): number => {
    const at = 0x4000 + procs.size * 4;
    procs.set(at, run);
    return at;
  };
  const gates = new Map<string, number>();
  const host: ToolboxHost = {
    runtime: audio.runtime,
    queues: queues.registry,
    files,
    extended: extended.registry,
    io: disk.io,
    call: async (name, ...args) => Number(await invoke(name, args)),
    data: (name) => name.length,
    gate: (name, run) => {
      const made =
        gates.get(name) ??
        proc(async (...args) => Number((await run((index) => args[index] ?? 0)) ?? 0));
      gates.set(name, made);
      return made;
    },
    text: (at) => {
      const value = cf.value(at);
      return typeof value === "string" ? value : "";
    },
    warn: (message) => void warnings.push(message),
  };
  const tables: readonly Record<string, (args: GuestArguments) => unknown>[] = [
    audio.funcs,
    queues.funcs,
    audioFiles(cpu, heap, callGuest, disk.io, files),
    extended.funcs,
    cf.functions,
    audioToolbox(host),
    extra,
  ];
  for (const table of tables)
    for (const [name, run] of Object.entries(table)) functions.set(name, run);

  const call = async (name: string, ...args: number[]): Promise<number> =>
    Number(await invoke(`_${name}`, args));
  /** Makes a unit of this subtype and returns its handle. */
  const unit = async (type: string, subtype: string): Promise<number> => {
    const description = words(tag(type), tag(subtype), tag("appl"), 0, 0),
      made = words(0);
    const component = await call("AudioComponentFindNext", 0, description);
    expect(await call("AudioComponentInstanceNew", component, made)).toBe(0);
    return read32(cpu, made);
  };
  return {
    unit,
    ...{ cpu, view, live, procs, context, disk, cf, threads, audio, queues, warnings, host },
    ...{ alloc, bytes, words, proc, call },
    text: heap.text,
    raw: (name: string, ...args: number[]) => invoke(`_${name}`, args),
    word: (at: number) => read32(cpu, at),
    setWord: (at: number, value: number) => write32(cpu, at, value),
    string: (at: number) => readString(cpu, at),
    /** Calls a function whose last argument is where it puts a word, and returns that. */
    async out(name: string, ...args: number[]): Promise<number> {
      const at = words(0, 0);
      expect(await call(name, ...args, at), name).toBe(0);
      return read32(cpu, at);
    },
    async outDouble(name: string, ...args: number[]): Promise<number> {
      const at = words(0, 0);
      expect(await call(name, ...args, at), name).toBe(0);
      return view.getFloat64(at, true);
    },
    format: (at: number) => readDescription(cpu.read(at, 40)),
    describe: (format: Partial<StreamFormat>) => bytes(streamDescription(pcm(format))),
    description: (type: string, subtype: string) =>
      words(tag(type), tag(subtype), tag("appl"), 0, 0),
    /** An AudioBufferList whose buffers hold `parts`. */
    list: (channels: number, ...parts: Uint8Array[]) =>
      words(parts.length, ...parts.flatMap((part) => [channels, part.length, bytes(part)])),
  };
}
export type ToolboxGuest = ReturnType<typeof toolboxGuest>;

/** Interleaved signed 16-bit PCM unless told otherwise. */
export function pcm(format: Partial<StreamFormat>): StreamFormat {
  const bits = format.bits ?? 16,
    channels = format.channels ?? 1,
    frameBytes = format.frameBytes ?? ((format.flags ?? 0) & 32 ? bits / 8 : (bits / 8) * channels);
  return {
    format: tag("lpcm"),
    rate: 44100,
    flags: 12,
    packetBytes: frameBytes,
    packetFrames: 1,
    ...format,
    frameBytes,
    channels,
    bits,
  };
}
export const shorts = (...values: number[]): Uint8Array =>
  new Uint8Array(Int16Array.from(values).buffer);
export { double, fromSingle, fromWords, single } from "./words";
