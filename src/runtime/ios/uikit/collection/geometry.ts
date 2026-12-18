import { floatFromBits, GeometryField } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { Rect } from "./flow";

const { X, Y, Width, Height } = GeometryField;

export function readRect(args: GuestArguments): Rect {
  return [
    floatFromBits(args(X)),
    floatFromBits(args(Y)),
    floatFromBits(args(Width)),
    floatFromBits(args(Height)),
  ];
}
export function sizeOf(rect: readonly number[]): readonly [number, number] {
  return [rect[Width] ?? 0, rect[Height] ?? 0];
}
export function overlaps(left: Rect, right: Rect): boolean {
  return (
    left[X] < right[X] + right[Width] &&
    right[X] < left[X] + left[Width] &&
    left[Y] < right[Y] + right[Height] &&
    right[Y] < left[Y] + left[Height]
  );
}
