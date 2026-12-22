import { tag } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import tables from "./frame-tables.json";

// The tables come from ISO 11172-3 and 13818-3 (kilobits per second by layer and bit-rate index)
// and from ISO 14496-3 (sampling frequency index and channel configuration).

/** One compressed frame: its length with header, the header's length, and what it decodes to. */
export interface FrameHeader {
  readonly bytes: number;
  readonly headerBytes: number;
  readonly frames: number;
  readonly rate: number;
  readonly channels: number;
  readonly formatId: number;
  /** Bits per second of an MPEG frame; ADTS headers do not have it. */
  readonly bitRate: number;
}
export type FrameParser = (bytes: Uint8Array, at: number) => FrameHeader | null;

/** Bytes a parser needs to recognize a frame. */
export const FRAME_HEADER_BYTES = 7;
const SYNC = 0xff;
const Byte = { Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;
const KILOBIT = 1000;
const BITS_PER_BYTE = 8;

const MPEG_SYNC = 0xe0;
const Mpeg = {
  VersionShift: 3,
  LayerShift: 1,
  PairMask: 3,
  RateShift: 4,
  SampleRateShift: 2,
  Padding: 2,
  ModeShift: 6,
  Mono: 3,
  StereoChannels: 2,
  HeaderBytes: 4,
} as const;
/** The version field's values; 1 is reserved. */
const Version = { Mpeg25: 0, Reserved: 1, Mpeg1: 3 } as const;
const LAYER_IDS = [tag(".mp1"), tag(".mp2"), tag(".mp3")] as const;
const LAYERS = 3;
const HALF = 0.5;
const QUARTER = 0.25;
const LAYER_ONE_SLOT = 4;

/** The MPEG audio frame that starts at `at`; free-format frames have no known length and give null. */
export const mpegFrame: FrameParser = (bytes, at) => {
  const second = bytes[at + Byte.Second] ?? 0,
    third = bytes[at + Byte.Third] ?? 0,
    fourth = bytes[at + Byte.Fourth] ?? 0;
  if (bytes[at] !== SYNC || (second & MPEG_SYNC) !== MPEG_SYNC) return null;
  const version = (second >> Mpeg.VersionShift) & Mpeg.PairMask,
    layer = LAYERS - ((second >> Mpeg.LayerShift) & Mpeg.PairMask);
  const first = version === Version.Mpeg1,
    kilobits = tables[first ? "mpeg1BitRates" : "mpeg2BitRates"][layer]?.[third >> Mpeg.RateShift],
    base = tables.mpegSampleRates[(third >> Mpeg.SampleRateShift) & Mpeg.PairMask],
    formatId = LAYER_IDS[layer],
    fullFrames = tables.layerFrames[layer];
  if (version === Version.Reserved || !kilobits || !base || !formatId || !fullFrames) return null;
  const rate = base * (first ? 1 : version === Version.Mpeg25 ? QUARTER : HALF),
    frames = !first && layer === LAYERS - 1 ? fullFrames * HALF : fullFrames,
    bitRate = kilobits * KILOBIT,
    slot = layer === 0 ? LAYER_ONE_SLOT : 1,
    padding = third & Mpeg.Padding ? 1 : 0;
  return {
    bytes: (Math.floor((frames * bitRate) / BITS_PER_BYTE / rate / slot) + padding) * slot,
    headerBytes: 0,
    frames,
    rate,
    channels: fourth >> Mpeg.ModeShift === Mpeg.Mono ? 1 : Mpeg.StereoChannels,
    formatId,
    bitRate,
  };
};

const ADTS_SYNC = 0xf0;
const ADTS_SYNC_MASK = 0xf6;
const Adts = {
  NoChecksum: 1,
  RateShift: 2,
  RateMask: 15,
  ChannelHigh: 1,
  ChannelShift: 2,
  ChannelLowShift: 6,
  LengthHighMask: 3,
  LengthHighShift: 11,
  LengthMidShift: 3,
  LengthLowShift: 5,
  HeaderBytes: 7,
  ChecksumBytes: 2,
} as const;
const AAC_FRAMES = 1024;
const AAC = tag("aac ");

/** The ADTS frame that starts at `at`. */
export const adtsFrame: FrameParser = (bytes, at) => {
  const second = bytes[at + Byte.Second] ?? 0,
    third = bytes[at + Byte.Third] ?? 0,
    fourth = bytes[at + Byte.Fourth] ?? 0;
  if (bytes[at] !== SYNC || (second & ADTS_SYNC_MASK) !== ADTS_SYNC) return null;
  const rate = tables.aacSampleRates[(third >> Adts.RateShift) & Adts.RateMask],
    channels =
      tables.aacChannels[
        ((third & Adts.ChannelHigh) << Adts.ChannelShift) | (fourth >> Adts.ChannelLowShift)
      ];
  const length =
      ((fourth & Adts.LengthHighMask) << Adts.LengthHighShift) |
      ((bytes[at + Byte.Fifth] ?? 0) << Adts.LengthMidShift) |
      ((bytes[at + Byte.Sixth] ?? 0) >> Adts.LengthLowShift),
    headerBytes = Adts.HeaderBytes + (second & Adts.NoChecksum ? 0 : Adts.ChecksumBytes);
  if (!rate || !channels || length <= headerBytes) return null;
  return {
    bytes: length,
    headerBytes,
    frames: AAC_FRAMES,
    rate,
    channels,
    formatId: AAC,
    bitRate: 0,
  };
};

/** Whether two frames can belong to the same stream. */
export const sameStream = (a: FrameHeader, b: FrameHeader): boolean =>
  a.rate === b.rate && a.formatId === b.formatId;

export const frameFormat = (frame: FrameHeader): StreamFormat => ({
  format: frame.formatId,
  rate: frame.rate,
  flags: 0,
  packetBytes: 0,
  packetFrames: frame.frames,
  frameBytes: 0,
  channels: frame.channels,
  bits: 0,
});

const Side = { Mpeg1Stereo: 32, Mpeg1Mono: 17, Mpeg2Mono: 9 } as const;
const XING_FRAMES = 1;
const XING_BYTES = 2;
const WORD_BYTES = 4;
/** The name and flags come before the counts of frames and bytes. */
const XING_COUNTS_AT = 8;
const XING_HEADER_BYTES = 16;
const MPEG1_FRAMES = 1152;
const XING_NAMES: readonly number[] = [tag("Xing"), tag("Info")];

/** The frame and byte counts of a Xing or Info frame, which holds no audio of its own. */
export function xingCounts(
  bytes: Uint8Array,
  at: number,
  frame: FrameHeader,
): { frames?: number; bytes?: number } | null {
  const first = frame.frames === MPEG1_FRAMES,
    side = first
      ? frame.channels === 1
        ? Side.Mpeg1Mono
        : Side.Mpeg1Stereo
      : frame.channels === 1
        ? Side.Mpeg2Mono
        : Side.Mpeg1Mono;
  const start = at + Mpeg.HeaderBytes + side,
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (frame.formatId !== LAYER_IDS[LAYERS - 1] || start + XING_HEADER_BYTES > at + frame.bytes)
    return null;
  if (!XING_NAMES.includes(view.getUint32(start))) return null;
  const flags = view.getUint32(start + WORD_BYTES),
    framesAt = start + XING_COUNTS_AT,
    bytesAt = framesAt + (flags & XING_FRAMES ? WORD_BYTES : 0);
  return {
    ...(flags & XING_FRAMES ? { frames: view.getUint32(framesAt) } : {}),
    ...(flags & XING_BYTES ? { bytes: view.getUint32(bytesAt) } : {}),
  };
}
