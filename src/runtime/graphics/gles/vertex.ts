import { hasBlit } from "../gl-parameters";
import { float, Position, signed } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { Size, type VertexState } from "./vertex-state";
import { isForeignLayout, readsGuestMemory, stageAttributes } from "./attribute-staging";
import { uploadBytes, wordReader } from "./data";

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

export const isIndexType = (host: GlesContext, type: number): boolean => indexWidth(host, type) > 0;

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
    const previous = state.clientArrays.get(index);
    if (host.array && !isForeignLayout(type, stride, pointer)) {
      if (previous?.staging) host.gl().deleteBuffer(previous.staging);
      state.clientArrays.delete(index);
      host.gl().vertexAttribPointer(index, size, type, normalized, stride, pointer);
      return;
    }
    const buffer = host.array;
    const same =
      previous?.size === size &&
      previous.type === type &&
      previous.normalized === normalized &&
      previous.stride === stride &&
      previous.pointer === pointer &&
      previous.buffer === buffer;
    if (same) return;
    state.clientArrays.set(index, {
      ...{ size, type, normalized, stride, pointer, buffer },
      staging: previous?.staging,
      staged: undefined,
    });
  });
}

function elementIndices(
  host: GlesContext,
  pointer: number,
  count: number,
  width: number,
  live: boolean,
): Uint8Array | undefined {
  const { vertex: state } = host;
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

/** Runs `draw` with the arrays from `first` staged. */
export function drawVertices(
  host: GlesContext,
  { first, count, instances }: { first: number; count: number; instances: number },
  draw: () => void,
): void {
  host.flagDriverCheck();
  if (host.vertex.clientArrays.size && count)
    stageAttributes(host, { lastIndex: first + count - 1, instances });
  host.images.refresh();
  draw();
}

export interface Elements {
  readonly count: number;
  readonly type: number;
  /** A guest address, or an offset into the bound element buffer. */
  readonly pointer: number;
  readonly instances: number;
}
/** Runs `draw` with the arrays and indices staged, giving it the offset of the indices. */
export function drawElements(
  host: GlesContext,
  { count, type, pointer, instances }: Elements,
  draw: (offset: number) => void,
): void {
  host.flagDriverCheck();
  const width = indexWidth(host, type);
  if (!width) throw new Error("Unsupported GLES index type 0x" + type.toString(HEX_RADIX));
  const live = readsGuestMemory(host),
    indices = elementIndices(host, pointer, count, width, live);
  if (count && host.vertex.clientArrays.size)
    stageAttributes(host, {
      lastIndex: live && indices ? maxIndex(indices, width, count) : 0,
      instances,
    });
  host.images.refresh();
  draw(host.elements ? pointer : 0);
  if (!host.elements) host.gl().bindBuffer(Gles.ElementArrayBuffer, null);
}

function installDraws(host: GlesContext): void {
  host.bind("DrawArrays", (a) => {
    const first = signed(a(1)),
      count = signed(a(Position.Third));
    drawVertices(host, { first, count, instances: 1 }, () =>
      host.gl().drawArrays(a(0), first, count),
    );
  });
  const elements = (mode: number, count: number, type: number, pointer: number): void =>
    drawElements(host, { count, type, pointer, instances: 1 }, (offset) =>
      host.gl().drawElements(mode, count, type, offset),
    );
  host.bind("DrawElements", (a) => elements(a(0), a(1), a(Position.Third), a(Position.Fourth)));
  host.bind("DrawRangeElements", (a) =>
    elements(a(0), a(Position.Fourth), a(Position.Fifth), a(Position.Sixth)),
  );
}

const SQUARE = Float32Array.of(0, 0, 1, 0, 0, 1, 1, 1);
const SQUARE_CORNERS = 4;
/** Draws two triangles whose attribute 0 runs from (0, 0) to (1, 1), whichever way they face. */
export function drawSquare(host: GlesContext): void {
  const gl = host.gl(),
    { enabled, clientArrays } = host.vertex;
  const staging = clientArrays.get(0)?.staging;
  if (staging) gl.deleteBuffer(staging);
  clientArrays.delete(0);
  const created = host.square === undefined;
  host.square ??= gl.createBuffer();
  gl.bindBuffer(Gles.ArrayBuffer, host.square);
  if (created) gl.bufferData(Gles.ArrayBuffer, SQUARE, Gles.StaticDraw);
  gl.vertexAttribPointer(0, Components.Two, Gles.Float, false, 0, 0);
  if (!enabled.has(0)) gl.enableVertexAttribArray(0);
  enabled.add(0);
  if (host.culling) gl.disable(Gles.CullFace);
  host.images.refresh();
  host.flagDriverCheck();
  gl.drawArrays(Gles.TriangleStrip, 0, SQUARE_CORNERS);
  if (host.culling) gl.enable(Gles.CullFace);
  gl.bindBuffer(Gles.ArrayBuffer, host.handles.getBuffer(host.array));
}

/** Vertex arrays, with client-memory arrays staged into driver buffers when a draw reads them. */
export function installVertex(host: GlesContext): void {
  const { vertex: state } = host;
  installAttributeValues(host);
  installArrays(host, state);
  installDraws(host);
}
