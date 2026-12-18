import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { GuestAccess } from "../../objc/guest-access";

export const FloatCount = {
  Vector2: 2,
  Vector3: 3,
  Vector4: 4,
  Quaternion: 4,
  Matrix2: 4,
  Matrix3: 9,
  Matrix4: 16,
} as const;
export const ViewportInts = 4;

/** `count` float words of a by-value structure argument starting at argument `first`. */
export function readFloats(args: GuestArguments, first: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => floatFromBits(args(first + index)));
}
export function writeFloats(
  memory: Pick<GuestAccess, "write">,
  address: number,
  values: readonly number[],
): void {
  values.forEach((value, index) => memory.write(address + index * WORD_BYTES, floatBits(value)));
}
export function readMemoryFloats(
  memory: Pick<GuestAccess, "read">,
  address: number,
  count: number,
): number[] {
  return Array.from({ length: count }, (_, index) =>
    floatFromBits(memory.read(address + index * WORD_BYTES)),
  );
}
/** A structure result: the callee fills the buffer r0 points to and hands it back. */
export function returnStructure(
  memory: Pick<GuestAccess, "write">,
  destination: number,
  values: readonly number[],
): number {
  writeFloats(memory, destination, values);
  return destination;
}
