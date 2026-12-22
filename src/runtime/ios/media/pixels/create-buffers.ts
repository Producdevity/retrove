import { WORD_BYTES } from "../../abi/scalars";
import type { Size } from "../formats/image-geometry";
import type { MediaHost } from "../objects/media-host";
import type { BufferAttributes } from "./buffer-attributes";
import type { PixelBuffer, Plane } from "./pixel-buffers";
import type { PixelFormat } from "./pixel-formats";
import { layOut, NO_EDGES, planeDescriptors } from "./pixel-layout";

/** More bytes than any buffer of a 32-bit app can have. */
const MAX_BYTES = 0x40000000;

export interface Callback {
  readonly target: number;
  readonly context: number;
}
/** A buffer in memory of its own; undefined when it is too large or the allocator refuses. */
export async function allocateBuffer(
  host: MediaHost,
  format: PixelFormat,
  size: Size,
  { edges, alignment, allocator }: BufferAttributes,
): Promise<PixelBuffer | "too large" | undefined> {
  const { planes, bytes } = layOut(format, size, edges, alignment);
  if (bytes > MAX_BYTES) return "too large";
  const start = await host.allocate(allocator, bytes);
  if (!start) return undefined;
  if (allocator) host.retain(allocator);
  const placed = planes.map(({ offset, ...plane }) => ({ ...plane, address: start + offset }));
  host.cpu.write(start, new Uint8Array(bytes));
  if (format.planar) host.cpu.write(start, planeDescriptors(planes));
  return {
    ...size,
    format,
    base: format.planar ? start : (placed[0]?.address ?? 0),
    planar: format.planar,
    planes: placed,
    dataSize: bytes,
    edges,
    free: async () => {
      await host.deallocate(allocator, start);
      if (allocator) await host.release(allocator);
    },
  };
}
/** A buffer over the app's own pixels, which the callback gives back. */
export function wrapBytes(
  host: MediaHost,
  format: PixelFormat,
  size: Size,
  { address, bytesPerRow }: Pick<Plane, "address" | "bytesPerRow">,
  { target, context }: Callback,
): PixelBuffer {
  return {
    ...size,
    format,
    base: address,
    planar: false,
    planes: [{ ...size, address, bytesPerRow }],
    dataSize: bytesPerRow * size.height,
    edges: NO_EDGES,
    free: async () => {
      if (target) await host.callGuest(target, [context, address]);
    },
  };
}
/** The app's own memory behind a planar buffer: a descriptor block or null, and its planes. */
export interface PlanarBytes {
  readonly descriptor: number;
  readonly dataSize: number;
  readonly planes: readonly Plane[];
}
export function wrapPlanes(
  host: MediaHost,
  format: PixelFormat,
  size: Size,
  { descriptor, dataSize, planes }: PlanarBytes,
  { target, context }: Callback,
): PixelBuffer {
  return {
    ...size,
    format,
    base: descriptor,
    planar: true,
    planes,
    dataSize,
    edges: NO_EDGES,
    free: async () => {
      if (!target) return;
      const addresses = host.heap.alloc(planes.length * WORD_BYTES);
      planes.forEach(({ address }, index) => host.write(addresses + index * WORD_BYTES, address));
      await host.callGuest(target, [context, descriptor, dataSize, planes.length, addresses]);
      host.heap.free(addresses);
    },
  };
}
