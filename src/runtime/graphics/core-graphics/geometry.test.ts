import { expect, test } from "vite-plus/test";
import { geometry } from "./geometry";

const bits = (value: number) => {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  return view.getUint32(0, true);
};
const setup = () => {
  const writes = new Map<number, number[]>();
  let next = 0x1000;
  const cg = geometry(
    {
      write: (address, bytes) => {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        writes.set(
          address,
          Array.from({ length: bytes.byteLength / 4 }, (_, index) =>
            view.getFloat32(index * 4, true),
          ),
        );
      },
    },
    { zero: (size) => (next += size) },
  );
  return { cg, writes };
};
const call = (
  fn: ((args: (index: number) => number) => number | bigint) | undefined,
  values: number[],
) => fn?.((index) => values[index] ?? 0);

test("rect getters normalize negative sizes", () => {
  const { cg } = setup();
  expect(call(cg.funcs["_CGRectGetWidth"], [10, 0, -4, 2].map(bits))).toBe(bits(4));
  expect(call(cg.funcs["_CGRectGetMidY"], [0, 10, 0, -4].map(bits))).toBe(bits(8));
});

test("integral rects expand outward and keep null rects null", () => {
  const { cg, writes } = setup();
  call(cg.funcs["_CGRectIntegral"], [0x2000, ...[0.5, 1.25, 2, 2].map(bits)]);
  expect(writes.get(0x2000)).toEqual([0, 1, 3, 3]);
  call(cg.funcs["_CGRectIntegral"], [0x3000, ...[Infinity, 0, 1, 1].map(bits)]);
  expect(writes.get(0x3000)).toEqual([Infinity, Infinity, 0, 0]);
});

test("constants are written once into zeroed guest memory", () => {
  const { cg, writes } = setup();
  const identity = cg.constants.get("_CGAffineTransformIdentity");
  expect(identity && writes.get(identity)).toEqual([1, 0, 0, 1, 0, 0]);
});

test("containment, insets and scaled transforms follow CoreGraphics", () => {
  const { cg, writes } = setup();
  expect(call(cg.funcs["_CGRectGetMinX"], [10, 0, -4, 2].map(bits))).toBe(bits(6));
  expect(call(cg.funcs["_CGRectGetMaxY"], [0, 10, 0, -4].map(bits))).toBe(bits(10));
  const rect = [0, 0, 10, 10];
  expect(call(cg.funcs["_CGRectContainsPoint"], [...rect, 0, 9.5].map(bits))).toBe(1);
  expect(call(cg.funcs["_CGRectContainsPoint"], [...rect, 10, 5].map(bits))).toBe(0);
  expect(call(cg.funcs["_CGRectContainsRect"], [...rect, 2, 2, 8, 8].map(bits))).toBe(1);
  call(cg.funcs["_CGRectInset"], [0x2000, ...[...rect, 2, 3].map(bits)]);
  expect(writes.get(0x2000)).toEqual([2, 3, 6, 4]);
  call(cg.funcs["_CGRectInset"], [0x3000, ...[...rect, 6, 0].map(bits)]);
  expect(writes.get(0x3000)).toEqual([Infinity, Infinity, 0, 0]);
  call(cg.funcs["_CGAffineTransformScale"], [0x4000, ...[1, 0, 0, 1, 5, 6, 2, 3].map(bits)]);
  expect(writes.get(0x4000)).toEqual([2, 0, 0, 3, 5, 6]);
});

test("affine transforms compose, invert and apply", () => {
  const { cg, writes } = setup();
  call(cg.funcs["_CGAffineTransformMakeTranslation"], [0x5000, ...[3, 4].map(bits)]);
  expect(writes.get(0x5000)).toEqual([1, 0, 0, 1, 3, 4]);
  call(cg.funcs["_CGAffineTransformInvert"], [0x5100, ...[2, 0, 0, 4, 6, 8].map(bits)]);
  expect(writes.get(0x5100)).toEqual([0.5, -0, -0, 0.25, -3, -2]);
  call(cg.funcs["_CGAffineTransformConcat"], [
    0x5200,
    ...[2, 0, 0, 2, 0, 0, 1, 0, 0, 1, 5, 6].map(bits),
  ]);
  expect(writes.get(0x5200)).toEqual([2, 0, 0, 2, 5, 6]);
  call(cg.funcs["_CGPointApplyAffineTransform"], [0x5300, ...[1, 1, 2, 0, 0, 3, 1, 1].map(bits)]);
  expect(writes.get(0x5300)).toEqual([3, 4]);
  call(cg.funcs["_CGRectApplyAffineTransform"], [
    0x5400,
    ...[0, 0, 2, 1, -1, 0, 0, 1, 0, 0].map(bits),
  ]);
  expect(writes.get(0x5400)).toEqual([-2, 0, 2, 1]);
});

test("rectangle pairs treat the null rectangle as lying outside every other one", () => {
  const { cg, writes } = setup();
  const nothing = [Infinity, Infinity, 0, 0],
    first = [0, 0, 10, 10],
    second = [5, -5, 10, 10];
  const pair = (name: string, one: number[], other: number[]) => {
    call(cg.funcs[name], [0x2000, ...[...one, ...other].map(bits)]);
    return writes.get(0x2000);
  };
  const equal = (one: number[], other: number[]) =>
    call(cg.funcs["_CGRectEqualToRect"], [...one, ...other].map(bits));
  expect(pair("_CGRectIntersection", first, second)).toEqual([5, 0, 5, 5]);
  expect(pair("_CGRectIntersection", first, [20, 20, 1, 1])).toEqual(nothing);
  expect(pair("_CGRectIntersection", first, nothing)).toEqual(nothing);
  expect(pair("_CGRectUnion", first, second)).toEqual([0, -5, 15, 15]);
  expect(pair("_CGRectUnion", nothing, second)).toEqual(second);
  expect(pair("_CGRectUnion", nothing, nothing)).toEqual(nothing);
  expect(equal(first, [10, 10, -10, -10])).toBe(1);
  expect(equal(first, second)).toBe(0);
  expect(equal(nothing, nothing)).toBe(1);
});
