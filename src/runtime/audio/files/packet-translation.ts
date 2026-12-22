import { bytesView, tag } from "./audio-file-format";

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

/** Where the packets of a file or stream are. */
export interface PacketMap {
  /** Frames in every packet, or 0 when they differ. */
  readonly packetFrames: number;
  /** Whether byte offsets are exact rather than estimated. */
  readonly exact: boolean;
  packetOffset(index: number): number;
  packetAt(offset: number): number;
}

/** Bytes of a translation, whose value is also its input; undefined for other properties. */
export const translationBytes = (id: number): number | undefined =>
  !TRANSLATIONS.includes(id)
    ? undefined
    : id === Translation.PacketToFrame || id === Translation.FrameToPacket
      ? FRAME_TRANSLATION_BYTES
      : BYTE_TRANSLATION_BYTES;

/** Fills in the other side of a frame, packet or byte translation. */
export function translate(packets: PacketMap, id: number, bytes: Uint8Array): boolean {
  const view = bytesView(bytes),
    frames = packets.packetFrames,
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
