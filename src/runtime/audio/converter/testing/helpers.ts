import { expect } from "vite-plus/test";
import { Address, GUEST_PROC, fixture } from "./fixture";
import type { Pcm } from "./fixture";

export type Fixture = ReturnType<typeof fixture>;
export const MONO_16 = { rate: 44100, channels: 1 } as const;
export const BAD_USER_STATUS = 77;
export const USER_DATA = 0x1234;
export const WORD = 4;
export const BUFFER_SIZE_AT = 8;
const ARG_PACKETS = 1;
const ARG_LIST = 2;
const ARG_USER = 4;
const BUFFER_DATA_AT = 12;
const SAMPLE_BYTES = 2;
const RAMP_STEP = 100;
const OUTPUT_CAPACITY = 4096;

export const putInt16 = (x: Fixture, at: number, values: readonly number[]) =>
  values.forEach((value, index) => x.view.setInt16(at + index * SAMPLE_BYTES, value, true));
export const getInt16 = (x: Fixture, at: number, count: number) =>
  Array.from({ length: count }, (_, index) => x.view.getInt16(at + index * SAMPLE_BYTES, true));

export function converterFor(input: Pcm, output: Pcm) {
  const x = fixture();
  return { x, ref: x.create(input, output) };
}

/** An input callback delivering a mono ramp (sample i = 100 * i) in chunks. */
export function serveRamp(x: Fixture, chunk: number, total: number, failAfter?: number) {
  const requests: number[] = [];
  let offset = 0;
  x.proc((args) => {
    const packets = args[ARG_PACKETS] ?? 0,
      list = args[ARG_LIST] ?? 0;
    expect(args[ARG_USER]).toBe(USER_DATA);
    requests.push(x.word(packets));
    if (failAfter !== undefined && requests.length > failAfter) return BAD_USER_STATUS;
    const count = Math.min(chunk, total - offset);
    putInt16(
      x,
      Address.Input,
      Array.from({ length: count }, (_, index) => (offset + index) * RAMP_STEP),
    );
    offset += count;
    x.view.setUint32(packets, count, true);
    x.view.setUint32(list + WORD + WORD, count * SAMPLE_BYTES, true);
    x.view.setUint32(list + WORD + BUFFER_DATA_AT - WORD, Address.Input, true);
    return 0;
  });
  return requests;
}

export async function fill(x: Fixture, ref: number, frames: number, capacity = OUTPUT_CAPACITY) {
  x.view.setUint32(Address.Word, frames, true);
  x.list(Address.OutputList, [{ data: Address.Output, size: capacity }], 1);
  const status = await x.call(
    "_AudioConverterFillComplexBuffer",
    ref,
    GUEST_PROC,
    USER_DATA,
    Address.Word,
    Address.OutputList,
    0,
  );
  return { status, frames: x.word(Address.Word) };
}
