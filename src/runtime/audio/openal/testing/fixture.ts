import { openAL } from "../imports";
import type { ALFunction } from "../runtime";
import type { AudioOutput } from "../output";

const MEMORY_BYTES = 0x10000;
const FIRST_POINTER = 64;
const POINTER_BYTES = 4;
const GATE_ADDRESS = 0x4000;

export function fixture() {
  const memory = new Uint8Array(MEMORY_BYTES),
    view = new DataView(memory.buffer),
    live = new Set<number>(),
    gates = new Map<string, ALFunction>();
  let next = FIRST_POINTER;
  let time = 0;
  const calls: { gain: number; distanceModel: number; stopped: boolean }[] = [];
  const output: AudioOutput = {
    get time() {
      return time;
    },
    rate: 8000,
    play: (_pcm, _at, _offset, _duration, properties) => {
      const call = {
        gain: properties.gain,
        distanceModel: properties.distanceModel,
        stopped: false,
      };
      calls.push(call);
      return {
        stop: () => {
          call.stopped = true;
        },
        gain: (value) => {
          call.gain = value;
        },
      };
    },
  };
  const runtime = openAL({
    read: (pointer, length) => memory.slice(pointer, pointer + length),
    readWord: (pointer) => view.getUint32(pointer, true),
    writeWord: (pointer, value) => view.setUint32(pointer, value, true),
    write: (pointer, bytes) => memory.set(bytes, pointer),
    text: (pointer) =>
      new TextDecoder().decode(memory.subarray(pointer, memory.indexOf(0, pointer))),
    string: () => 0,
    allocate: () => {
      const pointer = next;
      next += POINTER_BYTES;
      live.add(pointer);
      return pointer;
    },
    free: (pointer) => {
      live.delete(pointer);
    },
    output: () => output,
    gate: (name, fn) => {
      gates.set(name, fn);
      return GATE_ADDRESS;
    },
  });
  const call = (name: string, ...args: number[]): number | bigint | void => {
    const fn = runtime.funcs[name];
    if (!fn) throw new Error(`Missing ${name}`);
    return fn((index) => args[index] ?? 0);
  };
  const device = call("_alcOpenDevice", 0),
    context = call("_alcCreateContext", Number(device), 0);
  call("_alcMakeContextCurrent", Number(context));
  return {
    ...runtime,
    call,
    view,
    memory,
    calls,
    live,
    gates,
    device: Number(device),
    context: Number(context),
    time: (value: number) => {
      time = value;
    },
  };
}
