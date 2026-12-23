import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import { storeFloats } from "../core-graphics/struct-store";
import type { CoreTextPlatform } from "./host";

type Memory = CoreTextPlatform["memory"];
const RANGE_BYTES = WORD_BYTES + WORD_BYTES;
const MATRIX_FLOATS = 6;
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

export function storeWords(memory: Memory, destination: number, values: readonly number[]): void {
  memory.write(destination, new Uint8Array(Int32Array.from(values).buffer));
}
/** Writes a float through an optional out pointer. */
export function storeFloat(memory: Memory, pointer: number, value: number): void {
  if (pointer) storeFloats(memory, pointer, [value]);
}
/** Writes a CFRange where a struct result is returned through the pointer in r0. */
export function storeRange(
  { memory }: Pick<CoreTextPlatform, "memory">,
  destination: number,
  location: number,
  length: number,
): number {
  const view = new DataView(new ArrayBuffer(RANGE_BYTES));
  view.setInt32(0, location, true);
  view.setInt32(WORD_BYTES, length, true);
  memory.write(destination, new Uint8Array(view.buffer));
  return destination;
}
export function readWords(memory: Memory, pointer: number, count: number): number[] {
  const bytes = memory.read(pointer, count * WORD_BYTES),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: count }, (_, index) => view.getUint32(index * WORD_BYTES, true));
}
/** Refuses a CTFont matrix other than the identity, which drawing would not honour. */
export function requireIdentity(memory: Memory, pointer: number): void {
  if (!pointer) return;
  const matrix = readWords(memory, pointer, MATRIX_FLOATS).map(floatFromBits);
  if (IDENTITY.some((value, index) => matrix[index] !== value))
    throw new Error("A CTFont with a transformation matrix is not supported.");
}
