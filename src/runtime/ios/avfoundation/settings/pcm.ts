import { LINEAR_PCM, streamDescription } from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { encodeFrames, pcmLayout } from "../../../audio/converter/format";
import type { PcmLayout } from "../../../audio/converter/format";
import type { Settings } from "./dictionary";
import { SoundKey } from "./keys";

const DEFAULT_BITS = 16;
const FLOAT_BITS = 32;
const BITS_PER_BYTE = 8;
const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8, NonInterleaved: 32 } as const;

/** The linear PCM that output settings ask for. */
export interface PcmOutput {
  readonly format: StreamFormat;
  readonly rate: number;
  readonly channels: number;
  /** Encodes interleaved frames; the channels of a planar format follow one another. */
  encode(samples: Float64Array): Uint8Array;
}

function swap(bytes: Uint8Array, size: number): void {
  for (let at = 0; at + size <= bytes.length; at += size) bytes.subarray(at, at + size).reverse();
}
function encoder(layout: PcmLayout, bigEndian: boolean): PcmOutput["encode"] {
  return (samples) => {
    const buffers = encodeFrames(layout, samples),
      bytes = new Uint8Array(buffers.reduce((total, buffer) => total + buffer.length, 0));
    let at = 0;
    for (const buffer of buffers) {
      bytes.set(buffer, at);
      at += buffer.length;
    }
    if (bigEndian) swap(bytes, layout.sampleBytes);
    return bytes;
  };
}

/**
 * The PCM format of audio settings, where `source` stands in for what they leave out. Undefined
 * for settings that make no sense or ask for a compressed format.
 */
export function pcmOutput(
  settings: Settings,
  source: { readonly rate: number; readonly channels: number },
): PcmOutput | undefined {
  if (settings.number(SoundKey.Format) !== LINEAR_PCM) return undefined;
  const rate = settings.number(SoundKey.Rate) ?? source.rate,
    channels = settings.number(SoundKey.Channels) ?? source.channels,
    float = settings.flag(SoundKey.Float),
    bits = settings.number(SoundKey.Bits) ?? (float ? FLOAT_BITS : DEFAULT_BITS),
    planar = settings.flag(SoundKey.Planar),
    bigEndian = settings.flag(SoundKey.BigEndian),
    frameBytes = (bits / BITS_PER_BYTE) * (planar ? 1 : channels);
  const little: StreamFormat = {
    format: LINEAR_PCM,
    rate,
    flags: (float ? Flag.Float : Flag.Signed) | Flag.Packed | (planar ? Flag.NonInterleaved : 0),
    packetBytes: frameBytes,
    packetFrames: 1,
    frameBytes,
    channels,
    bits,
  };
  const layout = pcmLayout(streamDescription(little));
  if (!layout) return undefined;
  const format = bigEndian ? { ...little, flags: little.flags | Flag.BigEndian } : little;
  return { format, rate, channels, encode: encoder(layout, bigEndian) };
}
