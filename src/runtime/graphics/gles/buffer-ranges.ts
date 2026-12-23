import { signed, words3, words4 } from "./arguments";
import { guestBlock } from "./buffers";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { sourceBytes } from "./data";
import { ALL_MAP_ACCESS, MapAccess } from "./map-access";

/** The error a MapBufferRange call raises for these arguments, or 0. */
function rangeError(
  size: number,
  offset: number,
  length: number,
  access: number,
  mapped: boolean,
): number {
  if (offset < 0 || length <= 0 || offset + length > size || access & ~ALL_MAP_ACCESS)
    return Gles.InvalidValue;
  const reading = access & MapAccess.Read,
    writing = access & MapAccess.Write;
  const discarding =
    access & (MapAccess.InvalidateRange | MapAccess.InvalidateBuffer | MapAccess.Unsynchronized);
  if (mapped || (!reading && !writing) || (reading && discarding)) return Gles.InvalidOperation;
  if (access & MapAccess.FlushExplicit && !writing) return Gles.InvalidOperation;
  return 0;
}

/** EXT_map_buffer_range on the host copy of a buffer. */
export function installBufferRanges(host: GlesContext): void {
  host.bind("MapBufferRangeEXT", (a) => {
    const [target, offset, length, access] = words4(a);
    if (target !== Gles.ArrayBuffer && target !== Gles.ElementArrayBuffer) {
      host.setError(Gles.InvalidEnum);
      return 0;
    }
    const name = host.boundBuffer(target),
      backing = host.bufferData.get(name);
    if (!name || !backing) {
      host.setError(Gles.InvalidOperation);
      return 0;
    }
    const error = rangeError(
      backing.size,
      signed(offset),
      signed(length),
      access,
      host.mapped.has(name),
    );
    if (error) {
      host.setError(error);
      return 0;
    }
    const block = guestBlock(host, backing);
    if (!block) return 0;
    host.mapped.set(name, block.pointer + signed(offset));
    host.mapRanges.set(name, { offset: signed(offset), length: signed(length), access });
    return block.pointer + signed(offset);
  });
  host.bind("FlushMappedBufferRangeEXT", (a) => {
    const [target, offset, length] = words3(a);
    const name = host.boundBuffer(target),
      range = host.mapRanges.get(name),
      backing = host.bufferData.get(name),
      block = backing?.block;
    if (!range || !backing || !block || !(range.access & MapAccess.FlushExplicit))
      return host.setError(Gles.InvalidOperation);
    if (signed(offset) < 0 || signed(length) < 0 || signed(offset) + signed(length) > range.length)
      return host.setError(Gles.InvalidValue);
    const start = range.offset + signed(offset);
    const bytes = sourceBytes(host.cpu, block.pointer + start, signed(length));
    host.gl().bufferSubData(target, start, bytes);
    backing.bytes ??= new Uint8Array(backing.size);
    backing.bytes.set(bytes, start);
    backing.revision++;
    return undefined;
  });
}
