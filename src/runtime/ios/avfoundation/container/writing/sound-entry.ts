import type { StreamFormat } from "../../../../audio/files/audio-file-format";
import { bytesView } from "../../../../audio/files/audio-file-format";
import { box, fixed, fullBox, halves, joinBytes, words } from "./boxes";

/** Bytes that begin every sample description: six that are zero, and the data reference. */
const START = halves(0, 0, 0, 1);
export const SAMPLE_BITS = 16;
const Flag = { Float: 1, BigEndian: 2 } as const;
const HALF_RANGE = 0x10000;
/** What the second version of a sound description puts where the first has its values. */
const Second = { Version: 2, Channels: 3, Bits: 16, Compression: -2, Rate: 0x10000 } as const;
const SECOND_BYTES = 72;
const ALWAYS = 0x7f000000;
const Descriptor = { Stream: 3, Decoder: 4, Specific: 5, Sync: 6 } as const;
const LENGTH_BITS = 7;
const LENGTH_BYTES = 4;
const LENGTH_MORE = 0x80;
const LENGTH_MASK = 0x7f;
const AAC_OBJECT = 0x40;
const AUDIO_STREAM = 0x15;
const RESERVED_BYTES = 3;
const PREDEFINED = 2;

interface SoundShape {
  readonly rate: number;
  readonly channels: number;
}
/** A sound sample description. */
export const soundEntry = (
  name: string,
  { rate, channels }: SoundShape,
  ...boxes: readonly Uint8Array[]
): Uint8Array =>
  box(
    name,
    START,
    words(0, 0),
    halves(channels, SAMPLE_BITS, 0, 0),
    words(rate < HALF_RANGE ? fixed(rate) : 0),
    ...boxes,
  );
/** Little-endian 16-bit samples, as QuickTime files hold them. */
export const pcmEntry = (shape: SoundShape): Uint8Array => soundEntry("sowt", shape);

/** The sample description of any uncompressed sound. */
export function linearEntry(format: StreamFormat): Uint8Array {
  const { bits, flags, rate, channels, frameBytes } = format;
  if (bits === SAMPLE_BITS && rate < HALF_RANGE && !(flags & Flag.Float))
    return soundEntry(flags & Flag.BigEndian ? "twos" : "sowt", format);
  const seconds = new Uint8Array(Float64Array.BYTES_PER_ELEMENT);
  bytesView(seconds).setFloat64(0, rate);
  return box(
    "lpcm",
    START,
    halves(Second.Version, 0),
    words(0),
    halves(Second.Channels, Second.Bits, Second.Compression, 0),
    words(Second.Rate, SECOND_BYTES),
    seconds,
    words(channels, ALWAYS, bits, flags, frameBytes, 1),
  );
}

function descriptor(kind: number, ...content: readonly Uint8Array[]): Uint8Array {
  const body = joinBytes(content),
    length = Array.from({ length: LENGTH_BYTES }, (_, index) => {
      const left = LENGTH_BYTES - 1 - index;
      return ((body.length >> (left * LENGTH_BITS)) & LENGTH_MASK) | (left ? LENGTH_MORE : 0);
    });
  return joinBytes([Uint8Array.of(kind, ...length), body]);
}
/** The elementary stream descriptor around an AudioSpecificConfig. */
const streamDescriptor = (config: Uint8Array, bitRate: number): Uint8Array =>
  descriptor(
    Descriptor.Stream,
    new Uint8Array(RESERVED_BYTES),
    descriptor(
      Descriptor.Decoder,
      Uint8Array.of(AAC_OBJECT, AUDIO_STREAM),
      new Uint8Array(RESERVED_BYTES),
      words(bitRate, bitRate),
      descriptor(Descriptor.Specific, config),
    ),
    descriptor(Descriptor.Sync, Uint8Array.of(PREDEFINED)),
  );
/** The sample description of AAC, from a magic cookie or a bare AudioSpecificConfig. */
export function aacEntry(shape: SoundShape, cookie: Uint8Array, bitRate = 0): Uint8Array {
  const whole = cookie[0] === Descriptor.Stream;
  return soundEntry(
    "mp4a",
    shape,
    fullBox("esds", {}, whole ? cookie : streamDescriptor(cookie, bitRate)),
  );
}
