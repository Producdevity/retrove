import { MP3, replicatesBands } from "../../codecs/mpeg-decoder";
import type { ReadBytes } from "../audio-file-packets";
import { adtsFrame, frameFormat, mpegFrame, sameStream } from "../stream/frames";
import type { FrameHeader, FrameParser } from "../stream/frames";
import { frameCounts, xingFrame, type Gapless } from "../stream/xing";
import { ID3_HEADER_BYTES, id3Bytes, PROBE_PACKETS } from "../stream/stream-header";
import { AUDIO_READ_CHUNK_BYTES, AudioFileError, AudioFileStatus } from "../types";
import type { AudioFileRecord } from "../types";
import { aacFormats, PacketPlaces, packetRecord } from "./packet-record";
import { readPacketList } from "./packet-bytes";

/** More than any frame and the header after it, so that both lie in one read. */
const FRAME_ROOM = 8400;
/** How far a stream may start after its tag. */
const MAX_LEAD_BYTES = 65536;

/** The highest bit rates of MP3, and what Core Audio adds to the packets they make. */
const MaxBitRate = { Mpeg1: 320_000, Mpeg2: 160_000 } as const;
const MPEG1_MIN_RATE = 32000;
const MP3_PACKET_SLACK = 8;
/** An AAC packet has at most 6144 bits for a channel. */
const AAC_CHANNEL_BYTES = 768;
const BITS_PER_BYTE = 8;

function mp3PacketLimit({ rate, frames }: FrameHeader): number {
  const bits = rate < MPEG1_MIN_RATE ? MaxBitRate.Mpeg2 : MaxBitRate.Mpeg1;
  return Math.floor((bits * frames) / BITS_PER_BYTE / rate) + MP3_PACKET_SLACK;
}

/** Reads a file from front to back, with a view of the bytes around the place a parser is at. */
class ForwardReader {
  bytes: Uint8Array = new Uint8Array();
  #base = 0;
  constructor(
    private readonly source: ReadBytes,
    private readonly size: number,
  ) {}
  /** The index in `bytes` of file offset `at`, with the frame there and the next header loaded. */
  async locate(at: number): Promise<number> {
    const end = this.#base + this.bytes.length;
    if (at < this.#base || (at + FRAME_ROOM > end && end < this.size)) {
      this.#base = at;
      this.bytes = await this.source(at, Math.min(AUDIO_READ_CHUNK_BYTES, this.size - at));
    }
    return at - this.#base;
  }
}

interface FoundFrame {
  readonly at: number;
  readonly frame: FrameHeader;
  /** The frame's bytes; only valid until the next frame. */
  readonly bytes: Uint8Array;
}

/** The whole frames of a stream, wherever damage or tags interrupt it. */
async function* framesOf(
  read: ReadBytes,
  size: number,
  start: number,
  parser: FrameParser,
): AsyncGenerator<FoundFrame, void> {
  const reader = new ForwardReader(read, size);
  let first: FrameHeader | undefined,
    synced = false;
  for (let at = start; at < size;) {
    if (!first && at > start + MAX_LEAD_BYTES) return;
    const index = await reader.locate(at),
      { bytes } = reader,
      frame = parser(bytes, index),
      next = index + (frame?.bytes ?? 0);
    const fits = frame !== null && next <= bytes.length && (!first || sameStream(first, frame)),
      following: FrameHeader | null = fits && !synced ? parser(bytes, next) : null;
    // Out of step, a frame counts only if another one, or the end of the file, follows it.
    synced =
      fits &&
      (synced || at + frame.bytes === size || (following !== null && sameStream(frame, following)));
    if (!synced || !frame) {
      at++;
      continue;
    }
    first ??= frame;
    yield { at, frame, bytes: bytes.subarray(index, next) };
    at += frame.bytes;
  }
}

async function mpegFile(read: ReadBytes, size: number, start: number) {
  const places = new PacketPlaces();
  let first: FrameHeader | undefined,
    gapless: Gapless | undefined,
    constant = true;
  for await (const { at, frame, bytes } of framesOf(read, size, start, mpegFrame)) {
    if (!first) {
      const notes = xingFrame(bytes, 0, frame);
      first = frame;
      if (notes) {
        gapless = notes.gapless;
        continue;
      }
    }
    constant &&= frame.bitRate === first.bitRate;
    places.add(at, frame.bytes);
  }
  if (!first || !places.count || first.formatId !== MP3) return undefined;
  const format = frameFormat(first),
    total = places.count * format.packetFrames;
  return packetRecord(
    {
      type: "MPG3",
      formats: [format],
      places,
      counts: gapless && frameCounts(gapless, total),
      packetLimit: mp3PacketLimit(first),
      duration: total / format.rate,
      bitRate: constant ? first.bitRate : undefined,
      data: { at: places.dataAt, size: places.end - places.dataAt },
    },
    read,
  );
}

async function adtsFile(read: ReadBytes, size: number, start: number) {
  const places = new PacketPlaces();
  let first: { at: number; frame: FrameHeader } | undefined;
  for await (const { at, frame } of framesOf(read, size, start, adtsFrame)) {
    first ??= { at, frame };
    places.add(at + frame.headerBytes, frame.bytes - frame.headerBytes);
  }
  if (!first) return undefined;
  const { rate, channels } = first.frame,
    file = {
      type: "adts",
      places,
      packetLimit: AAC_CHANNEL_BYTES * channels,
      data: { at: first.at, size: places.end - first.at },
    } as const;
  const config = { rate, channels, short: false, replicatedRate: undefined },
    plain = packetRecord({ ...file, formats: aacFormats(config) }, read),
    probe = await readPacketList(plain, 0, Math.min(PROBE_PACKETS, places.count));
  if (!(await replicatesBands(rate, channels, probe))) return plain;
  return packetRecord(
    { ...file, formats: aacFormats({ ...config, replicatedRate: rate + rate }) },
    read,
  );
}

/** A file that is a plain run of MP3 or ADTS frames whose headers say enough, or undefined. */
export async function frameFile(
  read: ReadBytes,
  size: number,
): Promise<AudioFileRecord | undefined> {
  const start = id3Bytes(await read(0, Math.min(ID3_HEADER_BYTES, size)));
  if (start >= size) throw new AudioFileError(AudioFileStatus.Invalid);
  const head = await read(start, Math.min(FRAME_ROOM, size - start));
  if (adtsFrame(head, 0)) return adtsFile(read, size, start);
  return start || mpegFrame(head, 0) ? mpegFile(read, size, start) : undefined;
}
