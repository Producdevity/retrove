import tables from "../files/stream/frame-tables.json";

/** What an AudioSpecificConfig (ISO 14496-3) says about a stream of AAC packets. */
export interface AacConfig {
  /** The rate and channels of the AAC-LC layer. */
  readonly rate: number;
  readonly channels: number;
  /** The doubled rate with spectral band replication, when the config announces that. */
  readonly replicatedRate: number | undefined;
  /** Packets hold 960 frames rather than 1024. */
  readonly short: boolean;
}

const ObjectType = { LowComplexity: 2, Replication: 5, Escape: 31, ParametricStereo: 29 } as const;
const REPLICATING: readonly number[] = [ObjectType.Replication, ObjectType.ParametricStereo];
const Bits = {
  ObjectType: 5,
  LongObjectType: 6,
  RateIndex: 4,
  Rate: 24,
  Channels: 4,
  CoreAndExtension: 2,
} as const;
const ESCAPED_OBJECT_TYPES = 32;
const RATE_ESCAPE = 15;
const SYNC_EXTENSION = 0x2b7;
const SYNC_EXTENSION_BITS = 11;
const BITS_PER_BYTE = 8;
const TOP_BIT = 7;
const BINARY = 2;

/** Tags of the MPEG-4 descriptors that wrap the config in an MP4 file and a CAF cookie. */
const Descriptor = { Stream: 3, DecoderConfig: 4, SpecificInfo: 5 } as const;
const STREAM_FLAGS_AT = 2;
const STREAM_FIELDS_BYTES = 3;
const StreamFlag = { DependsOn: 0x80, Url: 0x40, Clock: 0x20 } as const;
const STREAM_WORD_BYTES = 2;
const DECODER_FIELDS_BYTES = 13;
const LENGTH_BASE = 128;
const LENGTH_MAX_BYTES = 4;
const VERSION_BYTES = 4;

class BitReader {
  #at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get left(): number {
    return this.bytes.length * BITS_PER_BYTE - this.#at;
  }
  take(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index++, this.#at++) {
      const byte = this.bytes[Math.floor(this.#at / BITS_PER_BYTE)] ?? 0;
      value = value * BINARY + ((byte >> (TOP_BIT - (this.#at % BITS_PER_BYTE))) & 1);
    }
    return value;
  }
}

function objectType(bits: BitReader): number {
  const type = bits.take(Bits.ObjectType);
  return type === ObjectType.Escape ? ESCAPED_OBJECT_TYPES + bits.take(Bits.LongObjectType) : type;
}
function sampleRate(bits: BitReader): number {
  const index = bits.take(Bits.RateIndex);
  return index === RATE_ESCAPE ? bits.take(Bits.Rate) : (tables.aacSampleRates[index] ?? 0);
}

/** The contents of the descriptor that starts `bytes`, if it has the tag. */
function descriptor(bytes: Uint8Array, tag: number): Uint8Array | undefined {
  if (bytes[0] !== tag) return undefined;
  let length = 0,
    at = 1;
  while (at <= LENGTH_MAX_BYTES) {
    const byte = bytes[at++] ?? 0;
    length = length * LENGTH_BASE + (byte % LENGTH_BASE);
    if (byte < LENGTH_BASE) break;
  }
  return bytes.subarray(at, at + length);
}
function specificConfig(cookie: Uint8Array): Uint8Array {
  const versioned = cookie[0] === 0 && cookie[VERSION_BYTES] === Descriptor.Stream,
    stream = descriptor(cookie.subarray(versioned ? VERSION_BYTES : 0), Descriptor.Stream);
  if (!stream) return cookie;
  const flags = stream[STREAM_FLAGS_AT] ?? 0;
  let at = STREAM_FIELDS_BYTES;
  if (flags & StreamFlag.DependsOn) at += STREAM_WORD_BYTES;
  if (flags & StreamFlag.Url) at += 1 + (stream[at] ?? 0);
  if (flags & StreamFlag.Clock) at += STREAM_WORD_BYTES;
  const decoder = descriptor(stream.subarray(at), Descriptor.DecoderConfig),
    info = decoder?.subarray(DECODER_FIELDS_BYTES);
  return (info && descriptor(info, Descriptor.SpecificInfo)) ?? new Uint8Array();
}

/** Parses a magic cookie: a bare AudioSpecificConfig or the MP4 descriptor around one. */
export function parseAacConfig(cookie: Uint8Array): AacConfig | null {
  const bits = new BitReader(specificConfig(cookie));
  let type = objectType(bits),
    replicatedRate: number | undefined;
  const rate = sampleRate(bits),
    channelIndex = bits.take(Bits.Channels);
  if (REPLICATING.includes(type)) {
    replicatedRate = sampleRate(bits);
    type = objectType(bits);
  }
  const channels = tables.aacChannels[channelIndex];
  if (bits.left < 0 || type !== ObjectType.LowComplexity || !rate || !channels) return null;
  const short = bits.take(1) === 1;
  if (bits.take(1)) return null;
  bits.take(1);
  // A second config after the first adds band replication in a way that old decoders skip.
  if (!replicatedRate && bits.left > SYNC_EXTENSION_BITS + Bits.ObjectType) {
    const extended =
      bits.take(SYNC_EXTENSION_BITS) === SYNC_EXTENSION &&
      objectType(bits) === ObjectType.Replication &&
      bits.take(1) === 1;
    if (extended) replicatedRate = sampleRate(bits);
  }
  return { rate, channels, short, replicatedRate: replicatedRate || undefined };
}

/** The AudioSpecificConfig of `config`, or null if its rate or channels have no code. */
export function specificConfigBytes(config: AacConfig): Uint8Array<ArrayBuffer> | null {
  const { rate, channels, replicatedRate, short } = config,
    rateIndex = tables.aacSampleRates.indexOf(rate),
    channelIndex = tables.aacChannels.indexOf(channels),
    extension = replicatedRate === undefined ? 0 : tables.aacSampleRates.indexOf(replicatedRate);
  if (rateIndex < 0 || channelIndex < 1 || extension < 0) return null;
  const fields: readonly (readonly [number, number])[] = [
    [
      replicatedRate === undefined ? ObjectType.LowComplexity : ObjectType.Replication,
      Bits.ObjectType,
    ],
    [rateIndex, Bits.RateIndex],
    [channelIndex, Bits.Channels],
    ...(replicatedRate === undefined
      ? []
      : ([
          [extension, Bits.RateIndex],
          [ObjectType.LowComplexity, Bits.ObjectType],
        ] as const)),
    [Number(short), 1],
    // No core coder and no extension.
    [0, Bits.CoreAndExtension],
  ];
  const text = fields.map(([value, width]) => value.toString(BINARY).padStart(width, "0")).join(""),
    bytes = new Uint8Array(Math.ceil(text.length / BITS_PER_BYTE));
  for (let index = 0; index < bytes.length; index++) {
    const byte = text.slice(index * BITS_PER_BYTE, (index + 1) * BITS_PER_BYTE);
    bytes[index] = Number.parseInt(byte.padEnd(BITS_PER_BYTE, "0"), BINARY);
  }
  return bytes;
}
