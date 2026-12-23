import { boxAt, BoxFields } from "../../../audio/files/packets/mp4-boxes";
import { samplePlaces } from "../../../audio/files/packets/mp4-samples";

const Table = { Count: 4, Entries: 8 } as const;
const Run = { Bytes: 8, Value: 4 } as const;
const WORD_BYTES = 4;
const SIGNED_LIMIT = 0x80000000;
const WORD_RANGE = 0x100000000;

/** The samples of a movie track in decoding order, with times in ticks of the media clock. */
export interface MovieSamples {
  readonly count: number;
  /** Where each sample starts in the file. */
  readonly at: ArrayLike<number>;
  readonly bytes: ArrayLike<number>;
  readonly decode: Float64Array;
  readonly presentation: Float64Array;
  readonly duration: Float64Array;
  /** The samples that can be decoded without others; undefined when all can. */
  readonly keys: readonly number[] | undefined;
}

/** Repeats each value of a run-length table for its samples. */
function runs(table: Uint8Array | undefined, count: number, signed: boolean): Float64Array {
  const values = new Float64Array(count);
  if (!table) return values;
  const fields = new BoxFields(table),
    entries = fields.entries(Table.Count, Table.Entries, Run.Bytes);
  for (let entry = 0, index = 0; entry < entries && index < count; entry++) {
    const at = Table.Entries + entry * Run.Bytes,
      word = fields.word(at + Run.Value),
      value = signed && word >= SIGNED_LIMIT ? word - WORD_RANGE : word,
      end = Math.min(count, index + fields.word(at));
    values.fill(value, index, end);
    index = end;
  }
  return values;
}

function keySamples(table: Uint8Array | undefined, count: number): number[] | undefined {
  if (!table) return undefined;
  const fields = new BoxFields(table),
    entries = fields.entries(Table.Count, Table.Entries, WORD_BYTES);
  return Array.from(
    { length: entries },
    (_, index) => fields.word(Table.Entries + index * WORD_BYTES) - 1,
  ).filter((sample) => sample >= 0 && sample < count);
}

export function readSamples(tables: Uint8Array, fileBytes: number): MovieSamples {
  const places = samplePlaces(tables, fileBytes),
    { count } = places,
    { offsets = [], starts } = places.table(),
    end = (index: number) => offsets[index + 1] ?? 0,
    start = (index: number) => offsets[index] ?? 0;
  const at = Float64Array.from(
      { length: count },
      (_, index) => starts?.[index] ?? places.dataAt + start(index),
    ),
    bytes = Float64Array.from({ length: count }, (_, index) => end(index) - start(index)),
    duration = runs(boxAt(tables, "stts"), count, false),
    shift = runs(boxAt(tables, "ctts"), count, true),
    decode = new Float64Array(count);
  for (let index = 1; index < count; index++)
    decode[index] = (decode[index - 1] ?? 0) + (duration[index - 1] ?? 0);
  return {
    count,
    at,
    bytes,
    decode,
    presentation: decode.map((ticks, index) => ticks + (shift[index] ?? 0)),
    duration,
    keys: keySamples(boxAt(tables, "stss"), count),
  };
}
