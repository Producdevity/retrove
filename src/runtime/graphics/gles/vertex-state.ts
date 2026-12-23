import { Gles } from "./constants";

export const Size = { Byte: 1, Short: 2, Word: 4 } as const;
export const TYPE_BYTES = new Map<number, number>([
  [Gles.Byte, Size.Byte],
  [Gles.UnsignedByte, Size.Byte],
  [Gles.Short, Size.Short],
  [Gles.UnsignedShort, Size.Short],
  [Gles.HalfFloat, Size.Short],
  [Gles.HalfFloatOes, Size.Short],
  [Gles.UnsignedInt, Size.Word],
  [Gles.Float, Size.Word],
  [Gles.Fixed, Size.Word],
]);

/**
 * A vertex attribute array that the driver cannot read where it is, and so is staged into a driver
 * buffer at draw time: it lies in guest memory, or in a buffer whose layout WebGL refuses.
 */
export interface StagedArray {
  readonly size: number;
  readonly type: number;
  readonly normalized: boolean;
  readonly stride: number;
  /** A guest address, or an offset into `buffer`. */
  readonly pointer: number;
  /** The guest's buffer, or zero for guest memory. */
  readonly buffer: number;
  staging: WebGLBuffer | null | undefined;
  /** The buffer contents that `staging` holds. */
  staged: { readonly backing: object; readonly revision: number } | undefined;
}

/** The vertex array state a vertex array object owns, apart from the driver's own copy. */
export interface VertexState {
  clientArrays: Map<number, StagedArray>;
  enabled: Set<number>;
  /** Instances per element of EXT_instanced_arrays, for attributes that have one. */
  divisors: Map<number, number>;
  indexStaging: WebGLBuffer | null | undefined;
}
export function newVertexState(): VertexState {
  return {
    clientArrays: new Map(),
    enabled: new Set(),
    divisors: new Map(),
    indexStaging: undefined,
  };
}
