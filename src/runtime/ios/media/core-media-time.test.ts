import { expect, test } from "vite-plus/test";
import { doubleBits } from "../abi/scalars";
import { CMTimeFlags, CORE_MEDIA_CONSTANTS, coreMediaTimeFunctions } from "./core-media-time";

const RESULT = 0x100;
const WORD_BITS = 32n;
const WORD_MASK = 0xffff_ffffn;
const SECONDS_TIMESCALE = 600;

function setup() {
  const memory = new Uint8Array(0x200);
  const functions = coreMediaTimeFunctions((address, bytes) => memory.set(bytes, address));
  const view = new DataView(memory.buffer);
  const call = (name: string, words: number[]) => {
    const handler = functions[name];
    if (!handler) throw new Error(name);
    return handler((index) => words[index] ?? 0);
  };
  const time = () => ({
    value: view.getBigInt64(RESULT, true),
    timescale: view.getInt32(RESULT + 8, true),
    flags: view.getUint32(RESULT + 12, true),
    epoch: view.getBigInt64(RESULT + 16, true),
  });
  return { call, time };
}
const words = (value: bigint): number[] => [
  Number(value & WORD_MASK),
  Number((value >> WORD_BITS) & WORD_MASK),
];
const double = (value: number) => words(doubleBits(value));

test("CMTimeMake fills the result through the hidden pointer", () => {
  const { call, time } = setup();
  expect(call("_CMTimeMake", [RESULT, ...words(-5n), SECONDS_TIMESCALE])).toBe(RESULT);
  expect(time()).toEqual({
    value: -5n,
    timescale: SECONDS_TIMESCALE,
    flags: CMTimeFlags.Valid,
    epoch: 0n,
  });
  call("_CMTimeMake", [RESULT, ...words(0x1_0000_0001n), 1]);
  expect(time().value).toBe(0x1_0000_0001n);
});

test("CMTimeMake with a non-positive timescale is invalid", () => {
  const { call, time } = setup();
  call("_CMTimeMake", [RESULT, ...words(7n), 0]);
  expect(time()).toEqual({ value: 0n, timescale: 0, flags: 0, epoch: 0n });
});

test("CMTimeMakeWithSeconds rounds to the timescale and handles special values", () => {
  const { call, time } = setup();
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(1.5), SECONDS_TIMESCALE]);
  expect(time()).toMatchObject({ value: 900n, timescale: SECONDS_TIMESCALE, flags: 1 });
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(Infinity), SECONDS_TIMESCALE]);
  expect(time().flags).toBe(CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity);
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(-Infinity), SECONDS_TIMESCALE]);
  expect(time().flags).toBe(CMTimeFlags.Valid | CMTimeFlags.NegativeInfinity);
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(NaN), SECONDS_TIMESCALE]);
  expect(time().flags).toBe(0);
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(1), 0]);
  expect(time().flags).toBe(0);
  call("_CMTimeMakeWithSeconds", [RESULT, ...double(1e18), SECONDS_TIMESCALE]);
  const reduced = time();
  expect(reduced.flags).toBe(CMTimeFlags.Valid | CMTimeFlags.HasBeenRounded);
  expect(reduced.timescale).toBeLessThan(SECONDS_TIMESCALE);
});

test("CMTimeGetSeconds reads the time passed in registers", () => {
  const { call } = setup();
  const seconds = (...words_: number[]) => {
    const bits = call("_CMTimeGetSeconds", words_);
    const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
    view.setBigUint64(0, BigInt(bits), true);
    return view.getFloat64(0, true);
  };
  expect(seconds(...words(900n), SECONDS_TIMESCALE, CMTimeFlags.Valid)).toBe(1.5);
  expect(seconds(...words(900n), SECONDS_TIMESCALE, 0)).toBeNaN();
  expect(seconds(0, 0, 1, CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity)).toBe(Infinity);
  expect(seconds(0, 0, 1, CMTimeFlags.Valid | CMTimeFlags.NegativeInfinity)).toBe(-Infinity);
  expect(seconds(0, 0, 1, CMTimeFlags.Valid | CMTimeFlags.Indefinite)).toBeNaN();
  expect(seconds(...words(-3n), 2, CMTimeFlags.Valid)).toBe(-1.5);
});

test("the exported CMTime constants hold their documented bytes", () => {
  const read = (name: string) => {
    const bytes = CORE_MEDIA_CONSTANTS.get(name);
    if (!bytes) throw new Error(name);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      size: bytes.length,
      flags: view.getUint32(12, true),
      timescale: view.getInt32(8, true),
    };
  };
  expect(read("_kCMTimeZero")).toEqual({ size: 24, flags: CMTimeFlags.Valid, timescale: 1 });
  expect(read("_kCMTimeInvalid")).toMatchObject({ size: 24, flags: 0 });
  expect(read("_kCMTimeIndefinite").flags).toBe(CMTimeFlags.Valid | CMTimeFlags.Indefinite);
  expect(read("_kCMTimePositiveInfinity").flags).toBe(
    CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity,
  );
  expect(read("_kCMTimeNegativeInfinity").flags).toBe(
    CMTimeFlags.Valid | CMTimeFlags.NegativeInfinity,
  );
  expect(read("_kCMTimeRangeZero").size).toBe(48);
  expect(read("_kCMTimeRangeInvalid").size).toBe(48);
});
