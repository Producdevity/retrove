import type { PacketLayout } from "../audio-file-packets";
import type { PacketMap } from "../packet-translation";
import { AudioFileError } from "../types";
import { FRAME_HEADER_BYTES } from "./frames";
import type { StreamInfo } from "./stream-header";
import { findFrame, StreamStatus } from "./stream-header";

export interface Packet {
  /** Offset of the packet's data in the bytes given to the packetizer. */
  readonly at: number;
  readonly bytes: number;
  /** Frames of a packet whose format has a variable number of them, else 0. */
  readonly frames: number;
}
export interface Slice {
  readonly packets: readonly Packet[];
  /** Bytes that need not come back: the packets, their headers and anything unreadable. */
  readonly used: number;
}

const HALVES = 2;

/** Splits the sound data of a stream into packets, wherever its chunks happen to end. */
export class Packetizer implements PacketMap {
  #index = 0;
  #position = 0;
  #synced = true;
  #bytes = 0;
  #seen = 0;
  #largest = 0;
  readonly #info: StreamInfo;

  constructor(info: StreamInfo) {
    this.#info = info;
  }
  /** Mean bytes of the packets found so far, or of all packets when that is known. */
  get averageBytes(): number {
    const { format, layout, dataSize, packetCount } = this.#info;
    if (format.packetBytes) return format.packetBytes;
    if (layout?.offsets && layout.count) return (layout.offsets[layout.count] ?? 0) / layout.count;
    if (dataSize && packetCount) return dataSize / packetCount;
    return this.#seen ? this.#bytes / this.#seen : 0;
  }
  get packetFrames(): number {
    return this.#info.format.packetFrames;
  }
  get largestBytes(): number {
    return this.#info.layout?.max ?? this.#largest;
  }
  /** Whether byte offsets of packets are exact rather than estimated from the mean. */
  get exact(): boolean {
    return !this.#info.parser;
  }

  packetOffset(index: number): number {
    const { layout, dataAt } = this.#info,
      start = layout?.starts?.[index];
    if (start !== undefined) return start - dataAt;
    return layout?.offsets?.[index] ?? Math.floor(index * this.averageBytes);
  }
  packetAt(offset: number): number {
    const { layout } = this.#info;
    if (!layout?.offsets) return this.averageBytes ? Math.floor(offset / this.averageBytes) : 0;
    let low = 0,
      high = layout.count;
    while (low < high) {
      const middle = Math.ceil((low + high) / HALVES);
      if (this.packetOffset(middle) <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** Expects the data of packet `index` next. */
  seek(index: number): void {
    this.#index = index;
    this.#position = this.packetOffset(index);
    this.#synced = this.exact;
  }
  /** Continues after lost data, which only streams with self-describing or equal packets allow. */
  skipGap(): void {
    if (this.#info.layout?.offsets) throw new AudioFileError(StreamStatus.CannotRecover);
    this.#synced = this.exact;
  }

  split(bytes: Uint8Array): Slice {
    if (this.#info.parser) return this.#frames(bytes);
    const { format, layout, dataSize } = this.#info;
    if (layout?.offsets) return this.#listed(bytes, layout, layout.offsets);
    const packets: Packet[] = [],
      size = format.packetBytes,
      end = Math.min(bytes.length, (dataSize ?? Infinity) - this.#position);
    let used = 0;
    for (; used + size <= end; used += size) packets.push({ at: used, bytes: size, frames: 0 });
    this.#index += packets.length;
    this.#position += used;
    // Chunks after the sound data are not packets.
    const finished = this.#position + size > (dataSize ?? Infinity);
    return { packets, used: finished ? bytes.length : used };
  }

  /** The packets of a table, which says where each of them is. */
  #listed(bytes: Uint8Array, layout: PacketLayout, offsets: ArrayLike<number>): Slice {
    const packets: Packet[] = [];
    let used = 0;
    for (; this.#index < layout.count; this.#index++) {
      const at = this.packetOffset(this.#index) - this.#position,
        size = (offsets[this.#index + 1] ?? 0) - (offsets[this.#index] ?? 0);
      if (at + size > bytes.length) {
        // What lies before the packet can go, but no more than has arrived.
        used = Math.max(used, Math.min(at, bytes.length));
        break;
      }
      packets.push({ at, bytes: size, frames: layout.frames?.[this.#index] ?? 0 });
      used = at + size;
    }
    if (this.#index >= layout.count) used = bytes.length;
    this.#position += used;
    return { packets, used };
  }

  #frames(bytes: Uint8Array): Slice {
    const { parser } = this.#info,
      packets: Packet[] = [];
    let used = 0;
    while (parser) {
      if (!this.#synced) {
        const found = findFrame(bytes, used, parser);
        if (!found) return { packets, used: found === null ? used : bytes.length };
        used = found.at;
        this.#synced = true;
      }
      if (bytes.length - used < FRAME_HEADER_BYTES) break;
      const frame = parser(bytes, used);
      if (!frame) {
        this.#synced = false;
        used++;
        continue;
      }
      if (used + frame.bytes > bytes.length) break;
      const size = frame.bytes - frame.headerBytes;
      packets.push({ at: used + frame.headerBytes, bytes: size, frames: 0 });
      used += frame.bytes;
      this.#index++;
      this.#seen++;
      this.#bytes += frame.bytes;
      this.#largest = Math.max(this.#largest, size);
    }
    this.#position += used;
    return { packets, used };
  }
}
