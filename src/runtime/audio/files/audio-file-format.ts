import { AudioFileError } from "./types";

const CODE_RANGE = 256;
export const ASBD_BYTES = 40;
const ASBD_FIELDS_AT = 8;
const FIELD_BYTES = 4;
const AsbdField = {
  Format: 0,
  Flags: 1,
  PacketBytes: 2,
  PacketFrames: 3,
  FrameBytes: 4,
  Channels: 5,
  Bits: 6,
} as const;
const Caf = {
  Rate: 0,
  Format: 8,
  Flags: 12,
  PacketBytes: 16,
  PacketFrames: 20,
  Channels: 24,
  Bits: 28,
} as const;
const Wave = { Channels: 2, Rate: 4, FrameBytes: 12, Bits: 14 } as const;
const CafFlag = { Float: 1, BigEndian: 2 } as const;
const AsbdFlag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8 } as const;
const LAYOUT_TAG_AT = 40;
export const FORMAT_ITEM_BYTES = 44;
/** kAudioChannelLayoutTag_Mono and _Stereo; other channel counts have several layouts. */
const LayoutTag = { Mono: 0x640001, Stereo: 0x650002 } as const;
const LAYOUT_TAGS: readonly number[] = [0, LayoutTag.Mono, LayoutTag.Stereo];
/** kAudioChannelLayoutTag_Unknown, which takes the channel count in its low half. */
const UNKNOWN_LAYOUT = 0xffff0000;
const WAVE_PCM = 1;
const WAVE_FLOAT = 3;
const BITS_PER_BYTE = 8;

export function tag(value: string): number {
  let code = 0;
  for (let index = 0; index < value.length; index++)
    code = code * CODE_RANGE + value.charCodeAt(index);
  return code;
}
export const UNSUPPORTED_TYPE = tag("typ?");
export const LINEAR_PCM = tag("lpcm");

export interface StreamFormat {
  format: number;
  rate: number;
  flags: number;
  packetBytes: number;
  packetFrames: number;
  frameBytes: number;
  channels: number;
  bits: number;
}

export function bytesView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
export function fourText(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + FIELD_BYTES));
}
export function streamDescription(format: StreamFormat): Uint8Array {
  const bytes = new Uint8Array(ASBD_BYTES),
    view = bytesView(bytes);
  view.setFloat64(0, format.rate, true);
  [
    format.format,
    format.flags,
    format.packetBytes,
    format.packetFrames,
    format.frameBytes,
    format.channels,
    format.bits,
  ].forEach((value, index) => view.setUint32(ASBD_FIELDS_AT + index * FIELD_BYTES, value, true));
  return bytes;
}
/** One AudioFormatListItem for `format`. */
export function formatListItem(format: StreamFormat): Uint8Array {
  const item = new Uint8Array(FORMAT_ITEM_BYTES);
  item.set(streamDescription(format));
  bytesView(item).setUint32(
    LAYOUT_TAG_AT,
    LAYOUT_TAGS[format.channels] ?? UNKNOWN_LAYOUT + format.channels,
    true,
  );
  return item;
}

/** An array of AudioFormatListItem, best format first. */
export function formatList(formats: readonly StreamFormat[]): Uint8Array {
  const list = new Uint8Array(formats.length * FORMAT_ITEM_BYTES);
  for (const [index, format] of formats.entries())
    list.set(formatListItem(format), index * FORMAT_ITEM_BYTES);
  return list;
}
/** Reads an AudioStreamBasicDescription. */
export function readDescription(bytes: Uint8Array): StreamFormat {
  const view = bytesView(bytes),
    word = (index: number) => view.getUint32(ASBD_FIELDS_AT + index * FIELD_BYTES, true);
  return {
    rate: view.getFloat64(0, true),
    format: word(AsbdField.Format),
    flags: word(AsbdField.Flags),
    packetBytes: word(AsbdField.PacketBytes),
    packetFrames: word(AsbdField.PacketFrames),
    frameBytes: word(AsbdField.FrameBytes),
    channels: word(AsbdField.Channels),
    bits: word(AsbdField.Bits),
  };
}
export function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(FIELD_BYTES);
  bytesView(bytes).setUint32(0, value, true);
  return bytes;
}
export function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(BigUint64Array.BYTES_PER_ELEMENT);
  bytesView(bytes).setBigUint64(0, value, true);
  return bytes;
}
export function f64(value: number): Uint8Array {
  const bytes = new Uint8Array(Float64Array.BYTES_PER_ELEMENT);
  bytesView(bytes).setFloat64(0, value, true);
  return bytes;
}

export function cafFormat(view: DataView): StreamFormat {
  const format = view.getUint32(Caf.Format),
    cafFlags = view.getUint32(Caf.Flags),
    packetBytes = view.getUint32(Caf.PacketBytes),
    packetFrames = view.getUint32(Caf.PacketFrames);
  const linear = format === LINEAR_PCM;
  const flags = linear
    ? (cafFlags & CafFlag.Float ? AsbdFlag.Float : AsbdFlag.Signed) |
      (cafFlags & CafFlag.BigEndian ? 0 : AsbdFlag.BigEndian) |
      AsbdFlag.Packed
    : cafFlags;
  return {
    format,
    rate: view.getFloat64(Caf.Rate),
    flags,
    packetBytes,
    packetFrames,
    frameBytes: linear && packetFrames ? packetBytes / packetFrames : 0,
    channels: view.getUint32(Caf.Channels),
    bits: view.getUint32(Caf.Bits),
  };
}

export function waveFormat(view: DataView): StreamFormat {
  const code = view.getUint16(0, true),
    bits = view.getUint16(Wave.Bits, true);
  if (code !== WAVE_PCM && code !== WAVE_FLOAT) throw new AudioFileError(UNSUPPORTED_TYPE);
  const frameBytes = view.getUint16(Wave.FrameBytes, true);
  return {
    format: LINEAR_PCM,
    rate: view.getUint32(Wave.Rate, true),
    flags:
      AsbdFlag.Packed |
      (code === WAVE_FLOAT ? AsbdFlag.Float : bits === BITS_PER_BYTE ? 0 : AsbdFlag.Signed),
    packetBytes: frameBytes,
    packetFrames: 1,
    frameBytes,
    channels: view.getUint16(Wave.Channels, true),
    bits,
  };
}
