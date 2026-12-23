import { WORD_BYTES } from "../../abi/scalars";
import { secondsOfTime } from "../../media/core-media-time";
import type { Time } from "../../media/time/rational";
import type { GuestArguments } from "../../objc/host";
import type { AvHost } from "../host";
import type { TrackTransform } from "../track-probe";
import { floatFromBits } from "../../abi/scalars";
import { readTime, TIME_WORDS, writeTimeRange } from "../time";
import { ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";

const EPOCH_WORD = 4;
const WORD_BITS = 32n;
const INT64_BITS = 64;
/** Words of a CMTimeRange in an argument list. */
export const SPAN_WORDS = TIME_WORDS + TIME_WORDS;
/** Words of a CGAffineTransform. */
export const TRANSFORM_WORDS = 6;
export const RECT_WORDS = 4;

/** A CMTime passed by value, with its epoch. */
export function timeArgument(args: GuestArguments, first: number): Time {
  const low = BigInt(args(first + EPOCH_WORD) >>> 0),
    high = BigInt(args(first + EPOCH_WORD + 1) >>> 0);
  return { ...readTime(args, first), epoch: BigInt.asIntN(INT64_BITS, low | (high << WORD_BITS)) };
}
export const spanArgument = (args: GuestArguments, first: number): Span => ({
  start: timeArgument(args, first),
  duration: timeArgument(args, first + TIME_WORDS),
});
export const floatArgument = (args: GuestArguments, index: number): number =>
  floatFromBits(args(index));
export const floatArguments = (args: GuestArguments, first: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => floatArgument(args, first + index));

export function transformArgument(args: GuestArguments, first: number): TrackTransform {
  const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = floatArguments(args, first, TRANSFORM_WORDS);
  return { a, b, c, d, tx, ty };
}
/** Writes a CMTimeRange where the caller asked for one. */
export function storeSpan(host: AvHost, address: number, { start, duration }: Span): void {
  if (address) writeTimeRange(host, address, start, duration);
}
/** Writes words where the caller asked for them. */
export function storeWords(host: AvHost, address: number, words: readonly number[]): void {
  if (address) words.forEach((word, index) => host.write(address + index * WORD_BYTES, word));
}
export const secondsSpan = ({ start, duration }: Span) => ({
  start: secondsOfTime(start),
  duration: secondsOfTime(duration),
});
export const NOTHING: Span = { start: ticks(0, 1), duration: ticks(0, 1) };
