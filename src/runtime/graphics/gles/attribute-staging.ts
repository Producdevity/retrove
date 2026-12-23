import { Gles } from "./constants";
import type { BufferBacking, GlesContext } from "./context";
import { uploadBytes } from "./data";
import { Size, TYPE_BYTES, type StagedArray } from "./vertex-state";

const HEX_RADIX = 16;
const FIXED_ONE = 0x10000;
/** The largest stride WebGL accepts. */
const MAX_STRIDE = 255;

/** The vertices and instances that a draw reads. */
export interface DrawExtent {
  readonly lastIndex: number;
  readonly instances: number;
}

/** Whether WebGL refuses the layout: GLfixed elements, long strides, or unaligned elements. */
export function isForeignLayout(type: number, stride: number, offset: number): boolean {
  const unit = TYPE_BYTES.get(type) ?? 1;
  return type === Gles.Fixed || stride > MAX_STRIDE || stride % unit > 0 || offset % unit > 0;
}

/** `count` elements one after another, with GLfixed as floats. */
function repacked(
  source: Uint8Array,
  array: StagedArray,
  width: number,
  count: number,
): Uint8Array<ArrayBuffer> {
  const stride = array.stride || width,
    output = new Uint8Array(count * width);
  for (let index = 0; index < count; index++) {
    const start = index * stride;
    output.set(source.subarray(start, start + width), index * width);
  }
  if (array.type === Gles.Fixed) {
    const view = new DataView(output.buffer);
    for (let at = 0; at < output.length; at += Size.Word)
      view.setFloat32(at, view.getInt32(at, true) / FIXED_ONE, true);
  }
  return output;
}

function upload(
  host: GlesContext,
  index: number,
  array: StagedArray,
  data: Uint8Array | undefined,
  packed: boolean,
): void {
  const gl = host.gl();
  array.staging ??= gl.createBuffer();
  gl.bindBuffer(Gles.ArrayBuffer, array.staging);
  if (data) gl.bufferData(Gles.ArrayBuffer, data, Gles.StaticDraw);
  gl.vertexAttribPointer(
    index,
    array.size,
    array.type === Gles.Fixed ? Gles.Float : array.type,
    array.normalized,
    packed ? 0 : array.stride,
    0,
  );
}

/** Converts all of a buffer's elements once for each change of its contents. */
function stageBuffer(
  host: GlesContext,
  index: number,
  array: StagedArray,
  backing: BufferBacking,
  width: number,
): void {
  const current = array.staged;
  if (current?.backing === backing && current.revision === backing.revision)
    return upload(host, index, array, undefined, true);
  const bytes = (backing.bytes ?? new Uint8Array(backing.size)).subarray(array.pointer),
    count = Math.max(0, Math.floor((bytes.length - width) / (array.stride || width)) + 1);
  array.staged = { backing, revision: backing.revision };
  return upload(host, index, array, repacked(bytes, array, width, count), true);
}

/** Uploads the staged arrays that a draw reads. */
export function stageAttributes(host: GlesContext, extent: DrawExtent): void {
  if (extent.lastIndex < 0 || extent.instances < 1) return;
  const { clientArrays, enabled, divisors } = host.vertex;
  let staged = false;
  for (const [index, array] of clientArrays) {
    if (!enabled.has(index)) continue;
    const width = (TYPE_BYTES.get(array.type) ?? 0) * array.size;
    if (!width) throw new Error("Unsupported GLES vertex type 0x" + array.type.toString(HEX_RADIX));
    staged = true;
    if (array.buffer) {
      const backing = host.bufferData.get(array.buffer);
      if (backing) stageBuffer(host, index, array, backing, width);
      continue;
    }
    const divisor = divisors.get(index),
      last = divisor ? Math.floor((extent.instances - 1) / divisor) : extent.lastIndex,
      data = uploadBytes(host.cpu, array.pointer, (array.stride || width) * last + width),
      packed = isForeignLayout(array.type, array.stride, 0);
    upload(host, index, array, packed ? repacked(data, array, width, last + 1) : data, packed);
  }
  if (staged) host.gl().bindBuffer(Gles.ArrayBuffer, host.handles.getBuffer(host.array));
}

/** Whether a draw stages an enabled attribute whose extent depends on the draw's indices. */
export function readsGuestMemory(host: GlesContext): boolean {
  const { clientArrays, enabled } = host.vertex;
  for (const [index, { buffer }] of clientArrays) if (!buffer && enabled.has(index)) return true;
  return false;
}
