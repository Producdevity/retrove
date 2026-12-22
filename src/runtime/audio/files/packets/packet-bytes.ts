import { readDescription, tag } from "../audio-file-format";
import type { PacketMap } from "../packet-translation";
import { AUDIO_READ_CHUNK_BYTES, type AudioFileRecord } from "../types";

const HALVES = 2;

/** Where packet `index` begins among the packets' bytes, without what lies between them. */
export function packetOffset(file: AudioFileRecord, index: number): number {
  return file.offsets?.[index] ?? index * file.packetBytes;
}
const packetStart = (file: AudioFileRecord, index: number): number =>
  file.starts?.[index] ?? file.dataAt + packetOffset(file, index);
const packetSize = (file: AudioFileRecord, index: number): number =>
  packetOffset(file, index + 1) - packetOffset(file, index);

/** The packet that holds byte `offset` of the sound data, or comes last before it. */
function packetAt(file: AudioFileRecord, offset: number): number {
  let low = 0,
    high = file.count - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / HALVES);
    if (packetStart(file, middle) - file.dataAt <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}
export function packetMap(file: AudioFileRecord): PacketMap {
  const description = file.props.get(tag("dfmt"));
  return {
    packetFrames: description ? readDescription(description).packetFrames : 0,
    exact: true,
    packetOffset: (index) => packetStart(file, index) - file.dataAt,
    packetAt: (offset) => packetAt(file, offset),
  };
}

/** The packets from `first` that one read can fetch, along with any small gaps between them. */
function span(file: AudioFileRecord, first: number, end: number): { next: number; bytes: number } {
  const start = packetStart(file, first);
  let bytes = packetSize(file, first),
    next = first + 1;
  for (; next < end; next++) {
    const at = packetStart(file, next) - start,
      total = at + packetSize(file, next);
    if (at < bytes || total > AUDIO_READ_CHUNK_BYTES) break;
    bytes = total;
  }
  return { next, bytes };
}

/** Reads the bytes of packets in order and gives them to `take` in pieces, with nothing between. */
export async function readPacketBytes(
  file: AudioFileRecord,
  first: number,
  count: number,
  take: (at: number, bytes: Uint8Array) => void,
): Promise<void> {
  const base = packetOffset(file, first),
    end = first + count;
  if (!file.starts) {
    const length = packetOffset(file, end) - base;
    for (let at = 0; at < length; at += AUDIO_READ_CHUNK_BYTES)
      take(
        at,
        await file.read(file.dataAt + base + at, Math.min(AUDIO_READ_CHUNK_BYTES, length - at)),
      );
    return;
  }
  for (let index = first; index < end;) {
    const { next, bytes } = span(file, index, end),
      start = packetStart(file, index),
      from = packetOffset(file, index),
      read = await file.read(start, bytes),
      packed = new Uint8Array(packetOffset(file, next) - from);
    for (; index < next; index++) {
      const at = packetStart(file, index) - start;
      packed.set(read.subarray(at, at + packetSize(file, index)), packetOffset(file, index) - from);
    }
    take(from - base, packed);
  }
}

/** The bytes of each of `count` packets. */
export async function readPacketList(
  file: AudioFileRecord,
  first: number,
  count: number,
): Promise<Uint8Array[]> {
  const base = packetOffset(file, first),
    bytes = new Uint8Array(packetOffset(file, first + count) - base);
  await readPacketBytes(file, first, count, (at, piece) => bytes.set(piece, at));
  return Array.from({ length: count }, (_, index) =>
    bytes.subarray(
      packetOffset(file, first + index) - base,
      packetOffset(file, first + index + 1) - base,
    ),
  );
}
