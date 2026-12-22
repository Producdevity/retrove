import type { GuestMemory } from "../memory/guest-memory";
import { bytesView } from "./files/audio-file-format";

export const DESCRIPTION_BYTES = 16;
const PACKET_BYTES_AT = 12;

/**
 * The packets that an array of AudioStreamPacketDescription finds in `data`. One that lies outside
 * is cut off, which leaves the decoder with a damaged packet.
 */
export function describedPackets(
  cpu: GuestMemory,
  descriptions: number,
  count: number,
  data: Uint8Array,
): Uint8Array[] {
  const view = bytesView(cpu.read(descriptions, count * DESCRIPTION_BYTES));
  return Array.from({ length: count }, (_, index) => {
    const at = index * DESCRIPTION_BYTES,
      start = Math.max(0, Number(view.getBigInt64(at, true)));
    return data.subarray(start, start + view.getUint32(at + PACKET_BYTES_AT, true));
  });
}
