import { Gles } from "./constants";

export const Size = { Byte: 1, Short: 2, Word: 4 } as const;
export const TYPE_BYTES = new Map<number, number>([
  [Gles.Byte, Size.Byte],
  [Gles.UnsignedByte, Size.Byte],
  [Gles.Short, Size.Short],
  [Gles.UnsignedShort, Size.Short],
  [Gles.UnsignedInt, Size.Word],
  [Gles.Float, Size.Word],
]);

/** A vertex attribute array that points into guest memory, staged into a driver buffer at draw time. */
export interface ClientArray {
  readonly size: number;
  readonly type: number;
  readonly normalized: boolean;
  readonly stride: number;
  readonly pointer: number;
  staging: WebGLBuffer | null | undefined;
}

/** The vertex array state a vertex array object owns, apart from the driver's own copy. */
export interface VertexState {
  clientArrays: Map<number, ClientArray>;
  enabled: Set<number>;
  indexStaging: WebGLBuffer | null | undefined;
}
export function newVertexState(): VertexState {
  return { clientArrays: new Map(), enabled: new Set(), indexStaging: undefined };
}
