import { tag } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import { containerOf, HEADER_BYTES, scanChunks } from "../audio-file-inspect";
import type { Container } from "../audio-file-inspect";
import { packetLayout } from "../audio-file-packets";
import type { FrameCounts, PacketLayout } from "../audio-file-packets";
import { AudioFileError } from "../types";
import { adtsFrame, FRAME_HEADER_BYTES, frameFormat, mpegFrame, sameStream } from "./frames";
import type { FrameHeader, FrameParser } from "./frames";
import { frameCounts, xingFrame } from "./xing";

export const StreamStatus = {
  UnsupportedType: tag("typ?"),
  UnsupportedFormat: tag("fmt?"),
  UnsupportedProperty: tag("pty?"),
  BadPropertySize: tag("!siz"),
  NotOptimized: tag("optm"),
  InvalidPacketOffset: tag("pck?"),
  InvalidFile: tag("dta?"),
  ValueUnknown: tag("unk?"),
  DataUnavailable: tag("more"),
  IllegalOperation: tag("nope"),
  CannotRecover: tag("dsc!"),
} as const;

/** How a stream splits into packets, known once its header has arrived. */
export interface StreamInfo {
  readonly type: number;
  readonly format: StreamFormat;
  /** Everything the packets can be decoded to, best first, when that is more than `format`. */
  readonly formats?: readonly StreamFormat[];
  readonly dataAt: number;
  /** Bytes and packets of sound data, when the header tells them. */
  readonly dataSize?: number;
  readonly packetCount?: number;
  readonly layout?: PacketLayout;
  readonly table?: FrameCounts;
  readonly cookie?: Uint8Array;
  /** Finds the length of each frame of a stream without a packet table. */
  readonly parser?: FrameParser;
  readonly bitRate?: number;
}

const HINTS = {
  adts: tag("adts"),
  layers: [tag("MPG1"), tag("MPG2"), tag("MPG3")],
} as const;
export const ID3_HEADER_BYTES = 10;
const ID3 = { Name: "ID3", SizeAt: 6, FooterFlag: 0x10, FlagsAt: 5 } as const;
const SYNCHSAFE_BASE = 128;
const SIZE_BYTES = 4;
const LAYER_DIGIT_BASE = tag(".mp1");
/** How far a hinted stream may start before its first frame. */
const MAX_SYNC_BYTES = 65536;

/** Thrown by reads past the data that has arrived. */
class NeedMore extends Error {}
const fail = (code: number): never => {
  throw new AudioFileError(code);
};

async function containerInfo(bytes: Uint8Array, container: Container): Promise<StreamInfo> {
  const read = (offset: number, length: number) =>
    offset + length > bytes.length
      ? Promise.reject(new NeedMore())
      : Promise.resolve(bytes.subarray(offset, offset + length));
  const { format, dataAt, dataSize, cookie, table } = await scanChunks(read, Infinity, container);
  if (dataAt === undefined) return fail(StreamStatus.InvalidFile);
  if (!format) return fail(StreamStatus.NotOptimized);
  if (!(format.rate > 0) || !format.channels) return fail(StreamStatus.InvalidFile);
  const variable = !format.packetBytes || !format.packetFrames;
  if (variable && !table) return fail(StreamStatus.NotOptimized);
  const known = Number.isFinite(dataSize),
    layout =
      variable || known
        ? await packetLayout(read, format, table, dataSize)
        : { count: 0, max: format.packetBytes };
  return {
    type: tag(container),
    format,
    dataAt,
    layout,
    ...(known ? { dataSize } : {}),
    ...(known || variable ? { packetCount: layout.count } : {}),
    ...(table ? { table } : {}),
    ...(cookie ? { cookie } : {}),
  };
}

/** Bytes of the ID3v2 tag at the start of the stream, or 0. */
export function id3Bytes(bytes: Uint8Array): number {
  if (String.fromCharCode(...bytes.subarray(0, ID3.Name.length)) !== ID3.Name) return 0;
  let size = 0;
  for (let index = 0; index < SIZE_BYTES; index++)
    size = size * SYNCHSAFE_BASE + ((bytes[ID3.SizeAt + index] ?? 0) % SYNCHSAFE_BASE);
  const footer = (bytes[ID3.FlagsAt] ?? 0) & ID3.FooterFlag ? ID3_HEADER_BYTES : 0;
  return ID3_HEADER_BYTES + size + footer;
}

/**
 * The first frame at or after `from` that another frame of the same stream follows. Null asks for
 * more data; undefined means that no frame starts in the bytes a stream may skip.
 */
export function findFrame(
  bytes: Uint8Array,
  from: number,
  parser: FrameParser,
  limit = MAX_SYNC_BYTES,
): { at: number; frame: FrameHeader } | null | undefined {
  for (let at = from; at <= from + limit; at++) {
    if (at + FRAME_HEADER_BYTES > bytes.length) return null;
    const frame = parser(bytes, at);
    if (!frame) continue;
    const next = at + frame.bytes;
    if (next + FRAME_HEADER_BYTES > bytes.length) return null;
    const following = parser(bytes, next);
    if (following && sameStream(frame, following)) return { at, frame };
  }
  return undefined;
}

function frameInfo(
  bytes: Uint8Array,
  start: number,
  parser: FrameParser,
  limit: number,
): StreamInfo | null {
  const found = findFrame(bytes, start, parser, limit);
  if (!found) return found === null ? null : fail(StreamStatus.UnsupportedType);
  const { at, frame } = found,
    format = frameFormat(frame);
  if (parser === adtsFrame) return { type: HINTS.adts, format, dataAt: at, parser };
  const counts = xingFrame(bytes, at, frame),
    type = HINTS.layers[frame.formatId - LAYER_DIGIT_BASE] ?? 0;
  const whole = (counts?.frames ?? 0) * frame.frames,
    played = counts?.gapless && whole ? frameCounts(counts.gapless, whole) : undefined;
  // The byte count of a Xing header includes the frame that holds it.
  return {
    type,
    format,
    parser,
    dataAt: counts ? at + frame.bytes : at,
    bitRate: frame.bitRate,
    ...(played ? { table: played } : {}),
    ...(counts?.frames ? { packetCount: counts.frames } : {}),
    ...(counts?.bytes ? { dataSize: counts.bytes - frame.bytes } : {}),
  };
}

/** Parses the start of a stream; null means that more data has to arrive first. */
export async function streamInfo(bytes: Uint8Array, hint: number): Promise<StreamInfo | null> {
  if (bytes.length < HEADER_BYTES) return null;
  const container = containerOf(bytes);
  if (container)
    try {
      return await containerInfo(bytes, container);
    } catch (error) {
      if (error instanceof NeedMore) return null;
      throw error;
    }
  const start = id3Bytes(bytes);
  if (start + FRAME_HEADER_BYTES > bytes.length) return null;
  const mpeg = HINTS.layers.includes(hint) || start > 0;
  if (adtsFrame(bytes, start)) return frameInfo(bytes, start, adtsFrame, 0);
  if (mpegFrame(bytes, start) || mpeg)
    return frameInfo(bytes, start, mpegFrame, mpeg ? MAX_SYNC_BYTES : 0);
  if (hint === HINTS.adts) return frameInfo(bytes, start, adtsFrame, MAX_SYNC_BYTES);
  return fail(StreamStatus.UnsupportedType);
}
