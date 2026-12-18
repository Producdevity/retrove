import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestCall, GuestHeap } from "../../guest-host";
import { formatBytes, LINEAR_PCM } from "../../queue/audio-queue-format";
import { audioConverters } from "../imports";

const MEMORY_BYTES = 0x40000;
const HEAP_START = 0x8000;
const HEAP_ALIGNMENT = 16;
export const Address = {
  Source: 0x100,
  Destination: 0x140,
  Ref: 0x180,
  Word: 0x1c0,
  Size: 0x1d0,
  OutputList: 0x200,
  InputList: 0x300,
  Input: 0x10000,
  Output: 0x20000,
} as const;
export const GUEST_PROC = 0x5000;
const Flag = { Float: 1, Signed: 4, Packed: 8, NonInterleaved: 32 } as const;
const BITS_PER_BYTE = 8;
const WORD_BYTES = 4;
const Bits = { Short: 16, Float: 32 } as const;
const BUFFER_BYTES = 12;

export interface Pcm {
  readonly rate: number;
  readonly channels: number;
  readonly bits?: number;
  readonly float?: boolean;
  readonly planar?: boolean;
}

export function description(pcm: Pcm): Uint8Array {
  const bits = pcm.bits ?? (pcm.float ? Bits.Float : Bits.Short),
    sample = bits / BITS_PER_BYTE,
    frameBytes = pcm.planar ? sample : sample * pcm.channels;
  return formatBytes({
    rate: pcm.rate,
    id: LINEAR_PCM,
    flags:
      Flag.Packed | (pcm.float ? Flag.Float : Flag.Signed) | (pcm.planar ? Flag.NonInterleaved : 0),
    packetBytes: frameBytes,
    packetFrames: 1,
    frameBytes,
    channels: pcm.channels,
    bits,
  });
}

export function fixture() {
  const memory = new Uint8Array(MEMORY_BYTES),
    view = new DataView(memory.buffer),
    live = new Set<number>(),
    procs = new Map<number, (args: readonly number[]) => number>();
  let next = HEAP_START;
  const cpu: GuestMemory = {
    read: (address, size) => memory.slice(address, address + size),
    write: (address, bytes) => memory.set(bytes, address),
  };
  const allocate = (bytes: number): number => {
    const address = next;
    next += Math.ceil(Math.max(1, bytes) / HEAP_ALIGNMENT) * HEAP_ALIGNMENT;
    live.add(address);
    return address;
  };
  const heap: GuestHeap = {
    alloc: allocate,
    zero: allocate,
    free: (address) => {
      live.delete(address);
    },
  };
  const guest: GuestCall = (entry, args) => {
    const proc = procs.get(entry);
    if (!proc) throw new Error(`no guest function at ${entry}`);
    return proc(args);
  };
  const funcs = audioConverters(cpu, heap, guest);
  const word = (address: number) => view.getUint32(address, true);
  const x = {
    memory,
    view,
    live,
    word,
    proc: (fn: (args: readonly number[]) => number) => procs.set(GUEST_PROC, fn),
    call: (name: string, ...args: number[]): Promise<number> | number => {
      const fn = funcs[name];
      if (!fn) throw new Error(name);
      return fn((index) => args[index] ?? 0);
    },
    /** Calls an import that completes without guest code. */
    sync: (name: string, ...args: number[]): number => {
      const result = x.call(name, ...args);
      if (typeof result !== "number") throw new Error(`${name} did not complete synchronously`);
      return result;
    },
    put: (address: number, bytes: Uint8Array) => memory.set(bytes, address),
    create(input: Pcm, output: Pcm): number {
      x.put(Address.Source, description(input));
      x.put(Address.Destination, description(output));
      const status = x.sync("_AudioConverterNew", Address.Source, Address.Destination, Address.Ref);
      if (status) throw new Error(`AudioConverterNew returned ${status}`);
      return word(Address.Ref);
    },
    /** An AudioBufferList of `sizes`, each buffer at its own address. */
    list(address: number, buffers: readonly { data: number; size: number }[], channels: number) {
      view.setUint32(address, buffers.length, true);
      for (const [index, buffer] of buffers.entries()) {
        const entry = address + WORD_BYTES + index * BUFFER_BYTES;
        view.setUint32(entry, channels, true);
        view.setUint32(entry + WORD_BYTES, buffer.size, true);
        view.setUint32(entry + BUFFER_BYTES - WORD_BYTES, buffer.data, true);
      }
    },
  };
  return x;
}
