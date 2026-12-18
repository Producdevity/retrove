import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import { affineArguments, type AffineTransform } from "./affine";
import { invert3D, isAffine3D } from "./transform3d-inverse";

const SIZE = 4;
/** Floats in a CATransform3D, stored row by row for row vectors. */
export const TRANSFORM3D_FLOATS = 16;
const VECTOR = 3;
const Cell = { A: 0, B: 1, C: 4, D: 5, TX: 12, TY: 13 } as const;
export type Transform3D = readonly number[];
type Store = (destination: number, values: readonly number[]) => number;

export const IDENTITY3D: Transform3D = Array.from({ length: TRANSFORM3D_FLOATS }, (_, index) =>
  Number(index % (SIZE + 1) === 0),
);
/** first then second, as CATransform3DConcat(first, second). */
export function concat3D(first: Transform3D, second: Transform3D): number[] {
  return first.map((_, index) => {
    const row = Math.floor(index / SIZE) * SIZE,
      column = index % SIZE;
    let sum = 0;
    for (let at = 0; at < SIZE; at++)
      sum += (first[row + at] ?? 0) * (second[at * SIZE + column] ?? 0);
    return sum;
  });
}
const scale3D = (x: number, y: number, z: number): Transform3D =>
  IDENTITY3D.map((value, index) =>
    index < VECTOR * SIZE ? value * ([x, y, z][index % SIZE] ?? 1) : value,
  );
const translation3D = (x: number, y: number, z: number): Transform3D =>
  IDENTITY3D.map((value, index) => [x, y, z][index - VECTOR * SIZE] ?? value);
function rotation3D(radians: number, x: number, y: number, z: number): Transform3D {
  const length = Math.hypot(x, y, z);
  if (!length) return IDENTITY3D;
  const sin = Math.sin(radians),
    cos = Math.cos(radians),
    rest = 1 - cos;
  const [u, v, w] = [x / length, y / length, z / length];
  return [
    [cos + u * u * rest, u * v * rest + w * sin, u * w * rest - v * sin, 0],
    [u * v * rest - w * sin, cos + v * v * rest, v * w * rest + u * sin, 0],
    [u * w * rest + v * sin, v * w * rest - u * sin, cos + w * w * rest, 0],
    [0, 0, 0, 1],
  ].flat();
}
/** How the transform looks from the front, without perspective. */
export function flatten3D(transform: Transform3D): AffineTransform {
  const cell = (index: number): number => transform[index] ?? 0;
  return [cell(Cell.A), cell(Cell.B), cell(Cell.C), cell(Cell.D), cell(Cell.TX), cell(Cell.TY)];
}
export function raise3D([a, b, c, d, tx, ty]: AffineTransform): Transform3D {
  const cells = new Map<number, number>([
    [Cell.A, a],
    [Cell.B, b],
    [Cell.C, c],
    [Cell.D, d],
    [Cell.TX, tx],
    [Cell.TY, ty],
  ]);
  return IDENTITY3D.map((value, index) => cells.get(index) ?? value);
}
export const transform3DArguments = (args: GuestArguments, first = 0): Transform3D =>
  IDENTITY3D.map((_, index) => floatFromBits(args(first + index)));

/** CATransform3D results return through the pointer in r0, so inputs start at r1. */
export function transform3DImports(store: Store): Record<string, (args: GuestArguments) => number> {
  const vector = (args: GuestArguments, first: number): [number, number, number] => [
    floatFromBits(args(first)),
    floatFromBits(args(first + 1)),
    floatFromBits(args(first + VECTOR - 1)),
  ];
  const own = 1 + TRANSFORM3D_FLOATS;
  const equal = (left: Transform3D, right: Transform3D): number =>
    Number(left.every((value, index) => value === right[index]));
  return {
    _CATransform3DIsIdentity: (args) => equal(transform3DArguments(args), IDENTITY3D),
    _CATransform3DEqualToTransform: (args) =>
      equal(transform3DArguments(args), transform3DArguments(args, TRANSFORM3D_FLOATS)),
    _CATransform3DIsAffine: (args) => Number(isAffine3D(transform3DArguments(args))),
    _CATransform3DInvert: (args) => {
      const matrix = transform3DArguments(args, 1);
      return store(args(0), invert3D(matrix) ?? matrix);
    },
    _CATransform3DMakeTranslation: (args) => store(args(0), translation3D(...vector(args, 1))),
    _CATransform3DMakeScale: (args) => store(args(0), scale3D(...vector(args, 1))),
    _CATransform3DMakeRotation: (args) =>
      store(args(0), rotation3D(floatFromBits(args(1)), ...vector(args, 1 + 1))),
    _CATransform3DTranslate: (args) =>
      store(args(0), concat3D(translation3D(...vector(args, own)), transform3DArguments(args, 1))),
    _CATransform3DScale: (args) =>
      store(args(0), concat3D(scale3D(...vector(args, own)), transform3DArguments(args, 1))),
    _CATransform3DRotate: (args) =>
      store(
        args(0),
        concat3D(
          rotation3D(floatFromBits(args(own)), ...vector(args, own + 1)),
          transform3DArguments(args, 1),
        ),
      ),
    _CATransform3DConcat: (args) =>
      store(args(0), concat3D(transform3DArguments(args, 1), transform3DArguments(args, own))),
    _CATransform3DMakeAffineTransform: (args) => store(args(0), raise3D(affineArguments(args, 1))),
    _CATransform3DGetAffineTransform: (args) =>
      store(args(0), flatten3D(transform3DArguments(args, 1))),
  };
}
