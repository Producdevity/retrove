import { bytesView, f64, streamDescription, tag, u32, u64 } from "../audio-file-format";
import { tableInfo } from "../audio-file-packets";
import type { Packetizer } from "./packetizer";
import type { StreamInfo } from "./stream-header";

/** kAudioFileStreamProperty_* in the order the parser announces them. */
const ORDER = [
  "ffmt",
  "dfmt",
  "flst",
  "mgic",
  "pnfo",
  "bcnt",
  "pcnt",
  "psze",
  "pkub",
  "abpp",
  "brat",
  "doff",
  "redy",
] as const;
export const ANNOUNCED = ORDER.map(tag);
export const READY = tag("redy");
/** Properties that exist but never have a value here: channel layout and info dictionary. */
const VALUELESS: readonly number[] = [tag("cmap"), tag("info")];
const Translation = {
  PacketToFrame: tag("pkfr"),
  FrameToPacket: tag("frpk"),
  PacketToByte: tag("pkby"),
  ByteToPacket: tag("bypk"),
} as const;
const TRANSLATIONS: readonly number[] = Object.values(Translation);
/** AudioFramePacketTranslation without tail padding, and AudioBytePacketTranslation. */
const FRAME_TRANSLATION_BYTES = 20;
const BYTE_TRANSLATION_BYTES = 24;
const At = { First: 0, Packet: 8, Offset: 16, Flags: 20 } as const;
/** kBytePacketTranslationFlag_IsEstimate. */
const ESTIMATE = 1;
const LAYOUT_TAG_AT = 40;
export const FORMAT_ITEM_BYTES = 44;
/** kAudioChannelLayoutTag_Mono and _Stereo; other channel counts have several layouts. */
const LayoutTag = { Mono: 0x640001, Stereo: 0x650002 } as const;
const LAYOUT_TAGS: readonly number[] = [0, LayoutTag.Mono, LayoutTag.Stereo];
/** kAudioChannelLayoutTag_Unknown, which takes the channel count in its low half. */
const UNKNOWN_LAYOUT = 0xffff0000;
const BITS_PER_BYTE = 8;

export const isStreamProperty = (id: number): boolean =>
  ANNOUNCED.includes(id) || VALUELESS.includes(id) || TRANSLATIONS.includes(id);
/** Bytes of a translation, whose value is also its input; undefined for other properties. */
export const translationBytes = (id: number): number | undefined =>
  !TRANSLATIONS.includes(id)
    ? undefined
    : id === Translation.PacketToFrame || id === Translation.FrameToPacket
      ? FRAME_TRANSLATION_BYTES
      : BYTE_TRANSLATION_BYTES;

/** One AudioFormatListItem for `format`. */
export function formatListItem(format: StreamInfo["format"]): Uint8Array {
  const item = new Uint8Array(FORMAT_ITEM_BYTES);
  item.set(streamDescription(format));
  bytesView(item).setUint32(
    LAYOUT_TAG_AT,
    LAYOUT_TAGS[format.channels] ?? UNKNOWN_LAYOUT + format.channels,
    true,
  );
  return item;
}

function bitRate(info: StreamInfo, average: number): number {
  const { format } = info;
  if (info.bitRate) return info.bitRate;
  return format.packetFrames
    ? Math.round((average * BITS_PER_BYTE * format.rate) / format.packetFrames)
    : 0;
}

/** The value of a property as guest bytes, or undefined when the stream does not tell it. */
export function streamProperty(
  info: StreamInfo,
  packets: Packetizer,
  id: number,
): Uint8Array | undefined {
  const { format, dataSize, packetCount } = info,
    average = packets.averageBytes;
  const values: Record<(typeof ORDER)[number], () => Uint8Array | undefined> = {
    redy: () => u32(1),
    ffmt: () => u32(info.type),
    dfmt: () => streamDescription(format),
    flst: () => formatListItem(format),
    mgic: () => info.cookie,
    pnfo: () => info.table && tableInfo(info.table),
    bcnt: () => (dataSize === undefined ? undefined : u64(BigInt(dataSize))),
    pcnt: () => (packetCount === undefined ? undefined : u64(BigInt(packetCount))),
    psze: () => (packets.largestBytes ? u32(packets.largestBytes) : undefined),
    pkub: () => (packets.largestBytes ? u32(packets.largestBytes) : undefined),
    abpp: () => (average ? f64(average) : undefined),
    brat: () => {
      const rate = bitRate(info, average);
      return rate ? u32(rate) : undefined;
    },
    doff: () => u64(BigInt(info.dataAt)),
  };
  const name = ORDER.find((entry) => tag(entry) === id);
  return name && values[name]();
}

/** Fills in the other side of a frame, packet or byte translation. */
export function translate(
  info: StreamInfo,
  packets: Packetizer,
  id: number,
  bytes: Uint8Array,
): boolean {
  const view = bytesView(bytes),
    frames = info.format.packetFrames,
    first = Number(view.getBigInt64(At.First, true)),
    packet = Number(view.getBigInt64(At.Packet, true));
  const wide = (at: number, value: number) => view.setBigInt64(at, BigInt(value), true);
  const flags = packets.exact ? 0 : ESTIMATE;
  switch (id) {
    case Translation.PacketToFrame:
      if (!frames) return false;
      wide(At.First, packet * frames);
      return true;
    case Translation.FrameToPacket:
      if (!frames) return false;
      wide(At.Packet, Math.floor(first / frames));
      view.setUint32(At.Offset, first % frames, true);
      return true;
    case Translation.PacketToByte:
      wide(At.First, packets.packetOffset(packet));
      view.setUint32(At.Flags, flags, true);
      return true;
    default: {
      const found = packets.packetAt(first);
      wide(At.Packet, found);
      view.setUint32(At.Offset, first - packets.packetOffset(found), true);
      view.setUint32(At.Flags, flags, true);
      return true;
    }
  }
}
