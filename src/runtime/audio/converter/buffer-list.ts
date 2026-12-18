import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";

export const BufferList = {
  Count: 0,
  First: 4,
  Stride: 12,
  Channels: 0,
  ByteSize: 4,
  Data: 8,
} as const;

export interface BufferEntry {
  readonly entry: number;
  readonly size: number;
  readonly data: number;
}

/** The first `count` AudioBuffers of a guest AudioBufferList, or undefined if it holds fewer. */
export function readBufferList(
  cpu: GuestMemory,
  list: number,
  count: number,
): BufferEntry[] | undefined {
  if (read32(cpu, list + BufferList.Count) < count) return undefined;
  const entries = Array.from({ length: count }, (_, index) => {
    const entry = list + BufferList.First + index * BufferList.Stride;
    return {
      entry,
      size: read32(cpu, entry + BufferList.ByteSize),
      data: read32(cpu, entry + BufferList.Data),
    };
  });
  return entries.every(({ data }) => data) ? entries : undefined;
}

/** Writes a list header with `count` empty buffers of `channels` channels each. */
export function writeEmptyList(
  cpu: GuestMemory,
  list: number,
  count: number,
  channels: number,
): void {
  write32(cpu, list + BufferList.Count, count);
  for (let index = 0; index < count; index++) {
    const entry = list + BufferList.First + index * BufferList.Stride;
    write32(cpu, entry + BufferList.Channels, channels);
    write32(cpu, entry + BufferList.ByteSize, 0);
    write32(cpu, entry + BufferList.Data, 0);
  }
}

export function listBytes(count: number): number {
  return BufferList.First + count * BufferList.Stride;
}
