import { MP3 } from "../../codecs/mpeg-decoder";
import { bytesView, tag } from "../audio-file-format";
import type { FrameCounts } from "../audio-file-packets";
import type { FrameHeader } from "./frames";

const FRAME_HEADER_BYTES = 4;
/** Bytes of side information between the frame header and the notes. */
const Side = { Mpeg1Stereo: 32, Mpeg1Mono: 17, Mpeg2Mono: 9 } as const;
const MPEG1_FRAMES = 1152;
const NAMES: readonly number[] = [tag("Xing"), tag("Info")];
const WORD_BYTES = 4;
/** The fields after the name and the flags that say which of them are there. */
const FIELDS_AT = 8;
const Field = { Frames: 1, Bytes: 2, Seek: 4, Quality: 8 } as const;
const SEEK_TABLE_BYTES = 100;
const MIN_BYTES = 16;
/** LAME's part, which FFmpeg writes too: a name, and later two 12-bit numbers of frames. */
const ENCODERS: readonly number[] = [tag("LAME"), tag("Lavf"), tag("Lavc")];
const GAPLESS_AT = 21;
const GAPLESS_BYTES = 3;
const GAPLESS_BITS = 12;
/** Frames that every MP3 decoder is late by; encoders leave them out of their own delay. */
const DECODER_DELAY = 529;

/** Frames of silence an encoder put before and after the audio. */
export interface Gapless {
  readonly delay: number;
  readonly padding: number;
}
export interface XingFrame {
  readonly frames?: number;
  readonly bytes?: number;
  readonly gapless?: Gapless;
}

function sideBytes(frame: FrameHeader): number {
  const mono = frame.channels === 1;
  if (frame.frames === MPEG1_FRAMES) return mono ? Side.Mpeg1Mono : Side.Mpeg1Stereo;
  return mono ? Side.Mpeg2Mono : Side.Mpeg1Mono;
}

/** The notes of a Xing or Info frame, which holds no audio of its own, or null for other frames. */
export function xingFrame(bytes: Uint8Array, at: number, frame: FrameHeader): XingFrame | null {
  const start = at + FRAME_HEADER_BYTES + sideBytes(frame),
    end = at + frame.bytes,
    view = bytesView(bytes);
  if (frame.formatId !== MP3 || start + MIN_BYTES > end || end > bytes.length) return null;
  if (!NAMES.includes(view.getUint32(start))) return null;
  const flags = view.getUint32(start + WORD_BYTES);
  let next = start + FIELDS_AT;
  const field = (flag: number, length: number): number | undefined => {
    if (!(flags & flag)) return undefined;
    next += length;
    return next - length;
  };
  const framesAt = field(Field.Frames, WORD_BYTES),
    bytesAt = field(Field.Bytes, WORD_BYTES);
  field(Field.Seek, SEEK_TABLE_BYTES);
  field(Field.Quality, WORD_BYTES);
  const gaplessAt = next + GAPLESS_AT,
    noted = gaplessAt + GAPLESS_BYTES <= end && ENCODERS.includes(view.getUint32(next)),
    // Both numbers lie in the low 24 bits of the word that starts a byte earlier.
    numbers = noted ? view.getUint32(gaplessAt - 1) % (1 << (GAPLESS_BITS + GAPLESS_BITS)) : 0;
  return {
    ...(framesAt === undefined ? {} : { frames: view.getUint32(framesAt) }),
    ...(bytesAt === undefined ? {} : { bytes: view.getUint32(bytesAt) }),
    ...(numbers
      ? { gapless: { delay: numbers >> GAPLESS_BITS, padding: numbers % (1 << GAPLESS_BITS) } }
      : {}),
  };
}

/** How the frames of a whole stream divide up, or undefined if the notes cannot be right. */
export function frameCounts({ delay, padding }: Gapless, total: number): FrameCounts | undefined {
  const priming = delay + DECODER_DELAY,
    remainder = Math.max(0, padding - DECODER_DELAY),
    valid = total - priming - remainder;
  return valid > 0 ? { valid: BigInt(valid), priming, remainder } : undefined;
}
