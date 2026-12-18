import { floatBits, WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import {
  INVALID_TIME,
  secondsOfTime,
  timeBytes,
  timeFromSeconds,
  TIME_BYTES,
} from "../media/core-media-time";
import type { Parts } from "../media/core-media-time";
import { TIMESCALE } from "./constants";

/** A CMTime passed by value: the 64-bit value, then timescale and flags, then the epoch. */
const Word = { Value: 0, Timescale: 2, Flags: 3 } as const;
const WORD_BITS = 32n;
const INT64_BITS = 64;
/** Words a CMTime takes in an argument list. */
export const TIME_WORDS = TIME_BYTES / WORD_BYTES;

/** Bytes of a CMTimeRange: two CMTimes. */
export const TIME_RANGE_BYTES = TIME_BYTES + TIME_BYTES;

export type Time = Parts;
export { INVALID_TIME };

export function readTime(args: GuestArguments, first: number): Time {
  const low = BigInt(args(first + Word.Value) >>> 0);
  const high = BigInt(args(first + Word.Value + 1) >>> 0);
  return {
    value: BigInt.asIntN(INT64_BITS, low | (high << WORD_BITS)),
    timescale: args(first + Word.Timescale) | 0,
    flags: args(first + Word.Flags) >>> 0,
  };
}

/** The words that pass a time to a block or method by value. */
export function timeWords(time: Time): number[] {
  const bytes = timeBytes(time);
  return Array.from(new Uint32Array(bytes.buffer), (word) => word);
}

export function secondsTime(seconds: number): Time {
  return timeFromSeconds(seconds, TIMESCALE);
}

export const timeSeconds = secondsOfTime;

export interface Writer {
  write(address: number, value: number): void;
}

export function writeWords(host: Writer, destination: number, bytes: Uint8Array): void {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / WORD_BYTES);
  words.forEach((word, index) => host.write(destination + index * WORD_BYTES, word));
}

export function writeTime(host: Writer, destination: number, time: Time): void {
  writeWords(host, destination, timeBytes(time));
}

export function writeTimeRange(
  host: Writer,
  destination: number,
  start: Time,
  duration: Time,
): void {
  writeTime(host, destination, start);
  writeTime(host, destination + TIME_BYTES, duration);
}

/** Writes a CGSize. */
export function writeSize(host: Writer, destination: number, width: number, height: number): void {
  host.write(destination, floatBits(width));
  host.write(destination + WORD_BYTES, floatBits(height));
}

/** Writes a CGAffineTransform: a, b, c, d, tx and ty as floats. */
export function writeTransform(
  host: Writer,
  destination: number,
  transform: { a: number; b: number; c: number; d: number; tx: number; ty: number },
): void {
  const { a, b, c, d, tx, ty } = transform;
  [a, b, c, d, tx, ty].forEach((entry, index) =>
    host.write(destination + index * WORD_BYTES, floatBits(entry)),
  );
}
