import { AudioFileError, AudioFileStatus } from "../types";
import { boxAt, BoxFields } from "./mp4-boxes";
import { PacketPlaces } from "./packet-record";

const WORD_BYTES = 4;
const WIDE_BYTES = 8;
const Sizes = { Same: 4, Count: 8, Entries: 12 } as const;
const Table = { Count: 4, Entries: 8 } as const;
const ChunkRun = { Bytes: 12, Samples: 4 } as const;
const TimeRun = { Bytes: 8, Delta: 4 } as const;
/** More packets than days of audio have. */
const MAX_PACKETS = 0x1000000;

/** Places the samples of a track: chunks have offsets, and runs of chunks have equal lengths. */
export function samplePlaces(tables: Uint8Array, fileBytes: number): PacketPlaces {
  const places = new PacketPlaces(),
    sizes = new BoxFields(boxAt(tables, "stsz")),
    runs = new BoxFields(boxAt(tables, "stsc")),
    short = boxAt(tables, "stco"),
    chunks = new BoxFields(short ?? boxAt(tables, "co64")),
    chunkStride = short ? WORD_BYTES : WIDE_BYTES;
  const same = sizes.word(Sizes.Same),
    samples = same
      ? sizes.word(Sizes.Count)
      : sizes.entries(Sizes.Count, Sizes.Entries, WORD_BYTES),
    runCount = runs.entries(Table.Count, Table.Entries, ChunkRun.Bytes),
    chunkCount = chunks.entries(Table.Count, Table.Entries, chunkStride);
  if (samples > MAX_PACKETS) throw new AudioFileError(AudioFileStatus.Invalid);
  const runStart = (run: number) => runs.word(Table.Entries + run * ChunkRun.Bytes) - 1;
  for (let chunk = 0, run = 0; chunk < chunkCount && places.count < samples; chunk++) {
    while (run + 1 < runCount && runStart(run + 1) <= chunk) run++;
    const at = Table.Entries + chunk * chunkStride,
      inChunk = runs.word(Table.Entries + run * ChunkRun.Bytes + ChunkRun.Samples);
    let start = short ? chunks.word(at) : chunks.wide(at);
    if (start < 0 || !Number.isSafeInteger(start))
      throw new AudioFileError(AudioFileStatus.Invalid);
    for (let index = 0; index < inChunk && places.count < samples; index++) {
      const bytes = same || sizes.word(Sizes.Entries + places.count * WORD_BYTES);
      // A file cut short still plays up to where it ends.
      if (start + bytes > fileBytes) return places;
      places.add(start, bytes);
      start += bytes;
    }
  }
  return places;
}

/** How long the samples last, in ticks of the track's clock. */
export function sampleTicks(tables: Uint8Array): number {
  const times = new BoxFields(boxAt(tables, "stts")),
    runs = times.entries(Table.Count, Table.Entries, TimeRun.Bytes);
  let ticks = 0;
  for (let run = 0; run < runs; run++) {
    const at = Table.Entries + run * TimeRun.Bytes;
    ticks += times.word(at) * times.word(at + TimeRun.Delta);
  }
  return ticks;
}
