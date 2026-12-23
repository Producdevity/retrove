import { write32 } from "../../memory/guest-memory";
import { Position, words2, words3, words4 } from "./arguments";
import { Gles, JS_COPY } from "./constants";
import type { GlesContext } from "./context";
import { sourceBytes, uploadBytes } from "./data";
import type { BufferBacking } from "./context";
import { MapAccess } from "./map-access";

function installUploads(host: GlesContext): void {
  host.bind("BufferData", (a) => {
    const [target, size, pointer, usage] = words4(a);
    const bytes = pointer ? sourceBytes(host.cpu, pointer, size) : null;
    if (bytes) host.gl().bufferData(target, bytes, usage);
    else host.gl().bufferData(target, size, usage);
    const name = target === Gles.ArrayBuffer ? host.array : host.elements;
    if (!name) return;
    const previous = host.bufferData.get(name);
    // A same-sized respecification keeps the guest block that MapBufferOES hands out.
    const block = previous?.size === size ? previous.block : host.releaseMapping(previous);
    if (block) block.current = false;
    host.mapped.delete(name);
    host.bufferData.set(name, { size, bytes, block, revision: 0 });
    host.memory.Buffer.set(name, 0, size);
    host.memory.Buffer.set(name, JS_COPY, bytes ? size : 0);
  });
  host.bind("BufferSubData", (a) => {
    const target = a(0),
      offset = a(1),
      bytes = uploadBytes(host.cpu, a(Position.Fourth), a(Position.Third));
    host.gl().bufferSubData(target, offset, bytes);
    const backing = host.bufferData.get(target === Gles.ArrayBuffer ? host.array : host.elements);
    if (!backing || offset + bytes.length > backing.size) return;
    backing.bytes ??= new Uint8Array(backing.size);
    backing.bytes.set(bytes, offset);
    backing.revision++;
    if (backing.block) backing.block.current = false;
  });
}

/**
 * Each buffer keeps one guest block across maps; it is rewritten only when the buffer changed
 * since the last unmap. Returns undefined, with GL_OUT_OF_MEMORY recorded, when none can be had.
 */
export function guestBlock(host: GlesContext, backing: BufferBacking): BufferBacking["block"] {
  let { block } = backing;
  if (!block) {
    const pointer = host.heap.alloc(backing.size);
    if (!pointer) {
      host.setError(Gles.OutOfMemory);
      return undefined;
    }
    block = { pointer, current: false };
    backing.block = block;
  }
  if (!block.current) host.cpu.write(block.pointer, backing.bytes ?? new Uint8Array(backing.size));
  return block;
}

/** The OES_mapbuffer window onto a buffer's host copy. */
function installMapping(host: GlesContext): void {
  host.bind("MapBufferOES", (a) => {
    const [target, access] = words2(a);
    if (access !== Gles.WriteOnlyOes) {
      host.setError(Gles.InvalidEnum);
      return 0;
    }
    const name = host.boundBuffer(target),
      backing = host.bufferData.get(name);
    if (!name || !backing || host.mapped.has(name)) {
      host.setError(Gles.InvalidOperation);
      return 0;
    }
    const block = guestBlock(host, backing);
    if (!block) return 0;
    host.mapped.set(name, block.pointer);
    host.mapRanges.delete(name);
    return block.pointer;
  });
  host.bind("UnmapBufferOES", (a) => {
    const target = a(0),
      name = host.boundBuffer(target),
      pointer = host.mapped.get(name),
      backing = host.bufferData.get(name);
    if (!pointer || !backing) {
      host.setError(Gles.InvalidOperation);
      return 0;
    }
    commitMapping(host, target, name, pointer, backing);
    return 1;
  });
  host.bind("GetBufferPointervOES", (a) => {
    const [target, name, pointer] = words3(a);
    if (name !== Gles.BufferMapPointerOes) {
      host.setError(Gles.InvalidEnum);
      return;
    }
    write32(host.cpu, pointer, host.mapped.get(host.boundBuffer(target)) ?? 0);
  });
}

/** Uploads what the guest wrote through a mapping; ranges mapped for reading write nothing. */
function commitMapping(
  host: GlesContext,
  target: number,
  name: number,
  pointer: number,
  backing: BufferBacking,
): void {
  const range = host.mapRanges.get(name);
  host.mapped.delete(name);
  host.mapRanges.delete(name);
  if (range && !(range.access & MapAccess.Write)) return;
  if (range && range.access & MapAccess.FlushExplicit) {
    if (backing.block) backing.block.current = false;
    return;
  }
  const start = range?.offset ?? 0,
    length = range?.length ?? backing.size;
  const bytes = uploadBytes(host.cpu, (backing.block?.pointer ?? pointer) + start, length);
  host.gl().bufferSubData(target, start, bytes);
  backing.bytes ??= new Uint8Array(backing.size);
  backing.bytes.set(bytes, start);
  backing.revision++;
  if (backing.block) backing.block.current = true;
}

const MappingQuery = {
  Access: 0x88bb,
  Mapped: 0x88bc,
  AccessFlags: 0x911f,
  Length: 0x9120,
  Offset: 0x9121,
} as const;
/** OES_mapbuffer and EXT_map_buffer_range parameters, which the driver knows nothing of. */
const MAPPING_QUERIES = new Map<number, (host: GlesContext, buffer: number) => number>([
  [MappingQuery.Access, () => Gles.WriteOnlyOes],
  [MappingQuery.Mapped, (host, buffer) => Number(host.mapped.has(buffer))],
  [
    MappingQuery.AccessFlags,
    (host, buffer) =>
      host.mapRanges.get(buffer)?.access ?? (host.mapped.has(buffer) ? MapAccess.Write : 0),
  ],
  [
    MappingQuery.Length,
    (host, buffer) =>
      host.mapRanges.get(buffer)?.length ??
      (host.mapped.has(buffer) ? (host.bufferData.get(buffer)?.size ?? 0) : 0),
  ],
  [MappingQuery.Offset, (host, buffer) => host.mapRanges.get(buffer)?.offset ?? 0],
]);

export function installBuffers(host: GlesContext): void {
  installUploads(host);
  installMapping(host);
  host.bind("GetBufferParameteriv", (a) => {
    const [target, name, pointer] = words3(a),
      mapping = MAPPING_QUERIES.get(name);
    if (!mapping)
      return write32(host.cpu, pointer, Number(host.gl().getBufferParameter(target, name)));
    const buffer = host.boundBuffer(target);
    if (!buffer) return host.setError(Gles.InvalidOperation);
    return write32(host.cpu, pointer, mapping(host, buffer));
  });
}
