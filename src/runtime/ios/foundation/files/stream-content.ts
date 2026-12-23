import type { GuestHeap } from "../../libc/guest-imports";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { HostResult } from "../../objc/host";
import { Status } from "./streams";

const CHUNK_BYTES = 16_384;
export interface StreamHost {
  readonly cpu: GuestMemory;
  readonly heap: Pick<GuestHeap, "alloc" | "free">;
  readonly send: (self: number, selector: string, args?: number[]) => Promise<HostResult>;
}
const signed = (value: HostResult): number => (typeof value === "number" ? value | 0 : 0);

/** Reads an NSInputStream, of any class, to its end; undefined when it fails. */
export async function readStream(
  { cpu, heap, send }: StreamHost,
  stream: number,
): Promise<Uint8Array | undefined> {
  if ((await send(stream, "streamStatus")) === Status.NotOpen) await send(stream, "open");
  const buffer = heap.alloc(CHUNK_BYTES);
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const count = signed(await send(stream, "read:maxLength:", [buffer, CHUNK_BYTES]));
      if (count < 0) return undefined;
      if (!count) break;
      chunks.push(cpu.read(buffer, count).slice());
    }
  } finally {
    heap.free(buffer);
  }
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}
/** Writes everything to an NSOutputStream the app has opened: the byte count, or 0 on failure. */
export async function writeStream(
  { cpu, heap, send }: StreamHost,
  stream: number,
  bytes: Uint8Array,
): Promise<number> {
  const buffer = heap.alloc(Math.max(1, bytes.length));
  try {
    cpu.write(buffer, bytes);
    for (let at = 0; at < bytes.length;) {
      const count = signed(
        await send(stream, "write:maxLength:", [buffer + at, bytes.length - at]),
      );
      if (count <= 0) return 0;
      at += count;
    }
    return bytes.length;
  } finally {
    heap.free(buffer);
  }
}
