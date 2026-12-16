import { WORD_BYTES } from "../../abi/scalars";

const FLOAT_VECTOR = 6;
export const Components = { Point: 2, Rectangle: 4 } as const;
export interface NibGeometryHost {
  bytes(pointer: number): Uint8Array;
  isString(pointer: number): boolean;
  text(pointer: number): string;
}
function component(bytes: Uint8Array, count: number, index: number): number {
  if (bytes.length !== 1 + count * WORD_BYTES || bytes[0] !== FLOAT_VECTOR)
    throw new Error("Unsupported nib geometry encoding.");
  const value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat32(
    1 + index * WORD_BYTES,
    true,
  );
  if (!Number.isFinite(value)) throw new Error("Invalid nib geometry coordinate.");
  return value;
}
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
/** Geometry is a float vector in NIBArchive nibs and a string such as "{{0, 0}, {320, 44}}" in keyed-archive nibs. */
export function geometry(host: NibGeometryHost, pointer: number, count: number): number[] {
  if (!host.isString(pointer)) {
    const bytes = host.bytes(pointer);
    return Array.from({ length: count }, (_, index) => component(bytes, count, index));
  }
  const values = (host.text(pointer).match(NUMBER) ?? []).map(Number);
  if (values.length !== count || !values.every(Number.isFinite))
    throw new Error("Unsupported nib geometry string.");
  return values;
}
