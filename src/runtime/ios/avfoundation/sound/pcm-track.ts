import { bytesView, LINEAR_PCM } from "../../../audio/files/audio-file-format";
import type { ReadBytes } from "../../../audio/files/audio-file-packets";
import { boxAt, BoxFields, boxesIn } from "../../../audio/files/packets/mp4-boxes";
import type { SampleReader } from "../../../audio/files/sample-reader";
import { decodeSamples, pcmCodec } from "../../../audio/queue/audio-queue-format";
import type { QueueFormat } from "../../../audio/queue/audio-queue-format";
import type { MovieTrack } from "../container/movie";

/** Offsets in a sound sample description, after its box header, by its version. */
const Entry = { Version: 8, Channels: 16, Bits: 18, Rate: 24 } as const;
const Second = { Rate: 32, Channels: 40, Bits: 48, Flags: 52, FrameBytes: 56 } as const;
const Extensions = { 0: 28, 1: 44 } as const;
const SECOND_VERSION = 2;
const FIXED_ONE = 0x10000;
const BITS_PER_BYTE = 8;
const LITTLE_AT = 1;
const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8 } as const;
const Bits = { Byte: 8, Short: 16, Word: 32 } as const;
const Table = { Count: 4, Entries: 8 } as const;
const ChunkRun = { Bytes: 12, Frames: 4 } as const;
const WORD_BYTES = 4;
const WIDE_BYTES = 8;

/** The sample format of the old QuickTime codes. */
function codedFormat(name: string, bits: number, little: boolean) {
  const order = little ? 0 : Flag.BigEndian;
  switch (name) {
    case "raw ":
      return { bits: Bits.Byte, flags: Flag.Packed };
    case "twos":
      return { bits, flags: Flag.Packed | Flag.Signed | (bits > Bits.Byte ? Flag.BigEndian : 0) };
    case "sowt":
      return { bits, flags: Flag.Packed | Flag.Signed };
    case "in32":
      return { bits: Bits.Word, flags: Flag.Packed | Flag.Signed | order };
    case "fl32":
      return { bits: Bits.Word, flags: Flag.Packed | Flag.Float | order };
    default:
      return undefined;
  }
}
/** The format of a track with uncompressed sound, or undefined for any other. */
export function pcmFormat({ description }: MovieTrack): QueueFormat | undefined {
  const { name, body } = description,
    view = bytesView(body);
  if (body.length < Extensions[0]) return undefined;
  const version = view.getUint16(Entry.Version);
  if (
    name === "lpcm" &&
    version === SECOND_VERSION &&
    body.length >= Second.FrameBytes + WORD_BYTES
  ) {
    const frameBytes = view.getUint32(Second.FrameBytes);
    return {
      rate: view.getFloat64(Second.Rate),
      id: LINEAR_PCM,
      flags: view.getUint32(Second.Flags),
      packetBytes: frameBytes,
      packetFrames: 1,
      frameBytes,
      channels: view.getUint32(Second.Channels),
      bits: view.getUint32(Second.Bits),
    };
  }
  const boxes = body.subarray(version === 1 ? Extensions[1] : Extensions[0]),
    order = version === 1 ? boxAt(boxes, "wave", "enda") : boxesIn(boxes)[0]?.body,
    coded = codedFormat(name, view.getUint16(Entry.Bits), order?.[LITTLE_AT] === 1),
    channels = view.getUint16(Entry.Channels);
  if (!coded) return undefined;
  const frameBytes = (channels * coded.bits) / BITS_PER_BYTE;
  return {
    rate: view.getUint32(Entry.Rate) / FIXED_ONE,
    id: LINEAR_PCM,
    flags: coded.flags,
    packetBytes: frameBytes,
    packetFrames: 1,
    frameBytes,
    channels,
    bits: coded.bits,
  };
}

interface Chunk {
  /** The first frame in the chunk, and where it is in the file. */
  readonly frame: number;
  readonly at: number;
}
/** Where the chunks of a track start. Every sample of uncompressed sound is one frame. */
function chunksOf(tables: Uint8Array): { chunks: Chunk[]; frames: number } {
  const short = boxAt(tables, "stco"),
    offsets = new BoxFields(short ?? boxAt(tables, "co64")),
    stride = short ? WORD_BYTES : WIDE_BYTES,
    runs = new BoxFields(boxAt(tables, "stsc")),
    runCount = runs.entries(Table.Count, Table.Entries, ChunkRun.Bytes),
    count = offsets.entries(Table.Count, Table.Entries, stride),
    chunks: Chunk[] = [];
  const runAt = (run: number) => Table.Entries + run * ChunkRun.Bytes;
  let frames = 0;
  for (let index = 0, run = 0; index < count; index++) {
    while (run + 1 < runCount && runs.word(runAt(run + 1)) - 1 <= index) run++;
    const at = Table.Entries + index * stride;
    chunks.push({ frame: frames, at: short ? offsets.word(at) : offsets.wide(at) });
    frames += runs.word(runAt(run) + ChunkRun.Frames);
  }
  return { chunks, frames };
}

/** Reads the frames of uncompressed sound, or undefined for a format that cannot be read. */
export function pcmReader(
  track: MovieTrack,
  format: QueueFormat,
  read: ReadBytes,
): SampleReader | undefined {
  const tables = boxAt(track.box, "mdia", "minf", "stbl");
  if (!tables || !pcmCodec(format)) return undefined;
  const { chunks, frames } = chunksOf(tables),
    { frameBytes, channels } = format;
  return {
    format,
    frames,
    async read(start, count) {
      const output = new Float32Array(count * channels);
      let index = Math.max(0, chunks.findIndex(({ frame }) => frame > start) - 1);
      if (start >= (chunks.at(-1)?.frame ?? 0)) index = chunks.length - 1;
      for (let done = 0; done < count && index < chunks.length; index++) {
        const chunk = chunks[index],
          end = chunks[index + 1]?.frame ?? frames;
        if (!chunk) break;
        const skipped = start + done - chunk.frame,
          length = Math.min(count - done, end - start - done),
          bytes = await read(chunk.at + skipped * frameBytes, length * frameBytes);
        output.set(decodeSamples(format, bytes, null) ?? [], done * channels);
        done += length;
      }
      return output;
    },
    close: () => undefined,
  };
}
