import { hasBlit } from "../gl-parameters";
import { float, Position, signed } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { Size, TYPE_BYTES } from "./vertex-state";
import { uploadBytes, wordReader } from "./data";
import type { VertexState } from "./vertex-state";

const HEX_RADIX = 16;
const BYTE_BITS = 8;
const Components = { Two: 2, Three: 3, Four: 4 } as const;

function indexWidth(host: GlesContext, type: number): number {
  if (type === Gles.UnsignedByte) return Size.Byte;
  if (type === Gles.UnsignedShort) return Size.Short;
  const gl = host.gl();
  return type === Gles.UnsignedInt && (hasBlit(gl) || gl.getExtension("OES_element_index_uint"))
    ? Size.Word
    : 0;
}

function maxIndex(indices: Uint8Array, width: number, count: number): number {
  let max = 0;
  for (let index = 0; index < count; index++) {
    let value = 0;
    for (let byte = width - 1; byte >= 0; byte--)
      value = value * (1 << BYTE_BITS) + (indices[index * width + byte] ?? 0);
    if (value > max) max = value;
  }
  return max;
}

function installAttributeValues(host: GlesContext): void {
  host.bind("VertexAttrib1f", (a) => {
    host.gl().vertexAttrib1f(a(0), float(a(1)));
  });
  host.bind("VertexAttrib2f", (a) => {
    host.gl().vertexAttrib2f(a(0), float(a(1)), float(a(Position.Third)));
  });
  host.bind("VertexAttrib3f", (a) => {
    host
      .gl()
      .vertexAttrib3f(a(0), float(a(1)), float(a(Position.Third)), float(a(Position.Fourth)));
  });
  host.bind("VertexAttrib4f", (a) => {
    host
      .gl()
      .vertexAttrib4f(
        a(0),
        float(a(1)),
        float(a(Position.Third)),
        float(a(Position.Fourth)),
        float(a(Position.Fifth)),
      );
  });
  const read = wordReader(host.cpu, Float32Array);
  host.bind("VertexAttrib1fv", (a) => host.gl().vertexAttrib1fv(a(0), read(a(1), 1)));
  host.bind("VertexAttrib2fv", (a) => host.gl().vertexAttrib2fv(a(0), read(a(1), Components.Two)));
  host.bind("VertexAttrib3fv", (a) =>
    host.gl().vertexAttrib3fv(a(0), read(a(1), Components.Three)),
  );
  host.bind("VertexAttrib4fv", (a) => host.gl().vertexAttrib4fv(a(0), read(a(1), Components.Four)));
}

function installArrays(host: GlesContext, state: VertexState): void {
  host.bind("EnableVertexAttribArray", (a) => {
    host.gl().enableVertexAttribArray(a(0));
    state.enabled.add(a(0));
  });
  host.bind("DisableVertexAttribArray", (a) => {
    host.gl().disableVertexAttribArray(a(0));
    state.enabled.delete(a(0));
  });
  host.bind("VertexAttribPointer", (a) => {
    const index = a(0),
      size = a(1),
      guestType = a(Position.Third),
      normalized = Boolean(a(Position.Fourth)),
      stride = a(Position.Fifth),
      pointer = a(Position.Sixth);
    const type = guestType === Gles.HalfFloatOes && hasBlit(host.gl()) ? Gles.HalfFloat : guestType;
    if (host.array) {
      const old = state.clientArrays.get(index);
      if (old?.staging) host.gl().deleteBuffer(old.staging);
      state.clientArrays.delete(index);
      host.gl().vertexAttribPointer(index, size, type, normalized, stride, pointer);
    } else {
      state.clientArrays.set(index, {
        size,
        type,
        normalized,
        stride,
        pointer,
        staging: state.clientArrays.get(index)?.staging,
      });
    }
  });
}

function stageAttributes(host: GlesContext, state: VertexState, lastIndex: number): void {
  if (lastIndex < 0) return;
  const gl = host.gl();
  for (const [index, attribute] of state.clientArrays) {
    if (!state.enabled.has(index)) continue;
    const unit = attribute.type === Gles.HalfFloat ? Size.Short : TYPE_BYTES.get(attribute.type);
    const width = (unit ?? 0) * attribute.size;
    if (!width)
      throw new Error("Unsupported GLES vertex type 0x" + attribute.type.toString(HEX_RADIX));
    const length = (attribute.stride || width) * lastIndex + width;
    attribute.staging ??= gl.createBuffer();
    gl.bindBuffer(Gles.ArrayBuffer, attribute.staging);
    gl.bufferData(
      Gles.ArrayBuffer,
      uploadBytes(host.cpu, attribute.pointer, length),
      Gles.StaticDraw,
    );
    gl.vertexAttribPointer(
      index,
      attribute.size,
      attribute.type,
      attribute.normalized,
      attribute.stride,
      0,
    );
  }
  gl.bindBuffer(Gles.ArrayBuffer, host.handles.getBuffer(host.array));
}

function elementIndices(
  host: GlesContext,
  state: VertexState,
  pointer: number,
  count: number,
  width: number,
  live: boolean,
): Uint8Array | undefined {
  if (!host.elements) {
    const indices = uploadBytes(host.cpu, pointer, count * width);
    state.indexStaging ??= host.gl().createBuffer();
    host.gl().bindBuffer(Gles.ElementArrayBuffer, state.indexStaging);
    host.gl().bufferData(Gles.ElementArrayBuffer, indices, Gles.StaticDraw);
    return indices;
  }
  if (!live) return undefined;
  const backing = host.bufferData.get(host.elements);
  if (backing && !backing.bytes) backing.bytes = new Uint8Array(backing.size);
  const bytes = backing?.bytes;
  if (!bytes || pointer + count * width > bytes.length)
    throw new Error("GLES element buffer data unavailable for client vertex arrays");
  return bytes.subarray(pointer, pointer + count * width);
}

/** Whether a draw reads an enabled attribute from guest memory. */
function readsClientArrays(state: VertexState): boolean {
  if (state.clientArrays.size)
    for (const index of state.clientArrays.keys()) if (state.enabled.has(index)) return true;
  return false;
}

function installDraws(host: GlesContext, state: VertexState): void {
  host.bind("DrawArrays", (a) => {
    host.flagDriverCheck();
    const first = signed(a(1)),
      count = signed(a(Position.Third));
    if (state.clientArrays.size && count) stageAttributes(host, state, first + count - 1);
    host.images.refresh();
    host.gl().drawArrays(a(0), first, count);
  });
  const drawElements = (mode: number, count: number, type: number, pointer: number): void => {
    host.flagDriverCheck();
    const width = indexWidth(host, type);
    if (!width) throw new Error("Unsupported GLES index type 0x" + type.toString(HEX_RADIX));
    const live = readsClientArrays(state);
    const indices = elementIndices(host, state, pointer, count, width, live);
    if (live && count && indices) stageAttributes(host, state, maxIndex(indices, width, count));
    host.images.refresh();
    host.gl().drawElements(mode, count, type, host.elements ? pointer : 0);
    if (!host.elements) host.gl().bindBuffer(Gles.ElementArrayBuffer, null);
  };
  host.bind("DrawElements", (a) => drawElements(a(0), a(1), a(Position.Third), a(Position.Fourth)));
  host.bind("DrawRangeElements", (a) =>
    drawElements(a(0), a(Position.Fourth), a(Position.Fifth), a(Position.Sixth)),
  );
}

/** Vertex arrays, with client-memory arrays staged into driver buffers when a draw reads them. */
export function installVertex(host: GlesContext): void {
  const { vertex: state } = host;
  installAttributeValues(host);
  installArrays(host, state);
  installDraws(host, state);
}
