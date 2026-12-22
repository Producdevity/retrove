import type { FrameCounts } from "../audio-file-packets";
import { boxAt, BoxFields } from "./mp4-boxes";

/** iTunes' comment: hexadecimal words, of which the second to fourth are the frame counts. */
const GAPLESS_NAME = "iTunSMPB";
const GAPLESS_TEXT_BYTES = 256;
const Words = { Priming: 1, Remainder: 2, Valid: 3 } as const;
const HEXADECIMAL = 16;
const DOUBLED = 2;
const Edits = { Count: 4, Entries: 8 } as const;
const EditEntry = {
  short: { duration: 0, start: 4, bytes: 12 },
  wide: { duration: 0, start: 8, bytes: 20 },
} as const;
/** The start time of an edit that shows nothing. */
const SHORT_EMPTY = 0xffffffff;

/** The clock of a track or movie. */
export interface Clock {
  /** Ticks in a second. */
  readonly scale: number;
}
export interface TrackTimes {
  readonly movie: Clock;
  readonly media: Clock;
  /** Frames per second and in all packets, both of the AAC-LC layer. */
  readonly rate: number;
  readonly total: number;
  /** Ticks of the media clock that the samples last. */
  readonly ticks: number;
}

function counts(priming: number, valid: number, total: number): FrameCounts | undefined {
  const remainder = total - priming - valid;
  if (priming < 0 || valid <= 0 || remainder < 0) return undefined;
  return { valid: BigInt(valid), priming, remainder };
}

function find(bytes: Uint8Array, name: string): number {
  for (let at = 0; at + name.length <= bytes.length; at++) {
    let same = 0;
    while (same < name.length && bytes[at + same] === name.charCodeAt(same)) same++;
    if (same === name.length) return at;
  }
  return -1;
}

/** The counts iTunes and Apple's encoders leave in a comment. */
function commentCounts(userData: Uint8Array, total: number): FrameCounts | undefined {
  const at = find(userData, GAPLESS_NAME);
  if (at < 0) return undefined;
  const start = at + GAPLESS_NAME.length,
    text = String.fromCharCode(...userData.subarray(start, start + GAPLESS_TEXT_BYTES)),
    words = /(?: [\dA-Fa-f]{8,16}){4,}/.exec(text)?.[0].trim().split(" ") ?? [];
  const word = (index: number) => Number.parseInt(words[index] ?? "", HEXADECIMAL),
    [priming, remainder, valid] = [word(Words.Priming), word(Words.Remainder), word(Words.Valid)];
  // With band replication some encoders count the frames of the doubled rate.
  const scale = (priming + remainder + valid) / total;
  return scale === 1 || scale === DOUBLED
    ? counts(priming / scale, valid / scale, total)
    : undefined;
}

/** The counts that the track's edit list gives, when it is one cut from the samples. */
function editCounts(edits: Uint8Array, times: TrackTimes): FrameCounts | undefined {
  const { movie, media, rate, total, ticks } = times,
    fields = new BoxFields(edits),
    wide = fields.version === 1,
    entry = wide ? EditEntry.wide : EditEntry.short;
  if (fields.entries(Edits.Count, Edits.Entries, entry.bytes) !== 1) return undefined;
  const value = (at: number) => (wide ? fields.wide(at) : fields.word(at)),
    start = value(Edits.Entries + entry.start),
    frames = (count: number, clock: Clock) => Math.round((count * rate) / clock.scale);
  if (start < 0 || start === SHORT_EMPTY) return undefined;
  const priming = frames(start, media),
    left = Math.min(total, frames(ticks, media)) - priming,
    cut = frames(value(Edits.Entries + entry.duration), movie);
  // The movie clock is coarse, so an edit that ends about where the samples do ends with them.
  const near = !cut || Math.abs(left - cut) <= Math.ceil(rate / movie.scale);
  return counts(priming, near ? left : Math.min(left, cut), total);
}

/** The frame counts of an MPEG-4 track, or undefined when the file does not tell them. */
export function trackCounts(
  movie: Uint8Array,
  track: Uint8Array,
  times: TrackTimes,
): FrameCounts | undefined {
  const comment = boxAt(movie, "udta") ?? boxAt(movie, "meta"),
    edits = boxAt(track, "edts", "elst");
  return (comment && commentCounts(comment, times.total)) ?? (edits && editCounts(edits, times));
}
