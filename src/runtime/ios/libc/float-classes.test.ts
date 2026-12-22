import { expect, test } from "vite-plus/test";
import { doubleWide, floatWord } from "./float-words";
import { halfBits, halfValue } from "./half-float";
import { libmMemoryImports } from "./libm-memory";
import { pureMathImports } from "./pure-math";

const table = pureMathImports();
const view = new DataView(new ArrayBuffer(8));
const words = (value: bigint): number[] => [Number(value & 0xffffffffn), Number(value >> 32n)];
const double = (x: number): number[] => words(doubleWide(x));
const wide = (x: bigint): number[] => words(BigInt.asUintN(64, x));
function call(name: string, args: readonly number[]): number | bigint {
  const run = table[`_${name}`];
  if (!run) throw new Error(`missing ${name}`);
  return run((index) => args[index] ?? 0);
}
function asDouble(value: number | bigint): number {
  view.setBigUint64(0, BigInt(value), true);
  return view.getFloat64(0, true);
}
function asFloat(value: number | bigint): number {
  view.setUint32(0, Number(value), true);
  return view.getFloat32(0, true);
}

test("classification tells every kind of number apart in both precisions", () => {
  // Kind, then the answers of isnan, isinf, isfinite, isnormal and signbit.
  for (const [x, kind, ...answers] of [
    [NaN, 1, 1, 0, 0, 0, 0],
    [Infinity, 2, 0, 1, 0, 0, 0],
    [-Infinity, 2, 0, 1, 0, 0, 1],
    [0, 3, 0, 0, 1, 0, 0],
    [-0, 3, 0, 0, 1, 0, 1],
    [1.5, 4, 0, 0, 1, 1, 0],
    [-1.5, 4, 0, 0, 1, 1, 1],
  ] as const)
    for (const [suffix, args] of [
      ["f", [floatWord(x)]],
      ["d", double(x)],
      ["l", double(x)],
    ] as const) {
      expect(call(`__fpclassify${suffix}`, args)).toBe(kind);
      const names = ["isnan", "isinf", "isfinite", "isnormal", "signbit"];
      expect(names.map((name) => call(`__${name}${suffix}`, args))).toEqual(answers);
      expect(names.map((name) => call(`__inline_${name}${suffix}`, args))).toEqual(answers);
    }
  expect(call("isnan", double(NaN))).toBe(1);
  expect(call("isinf", double(-Infinity))).toBe(1);
});

test("a number can be subnormal as a float but normal as a double", () => {
  expect(call("__fpclassifyf", [floatWord(1e-40)])).toBe(5);
  expect(call("__isnormalf", [floatWord(1e-40)])).toBe(0);
  expect(call("__fpclassifyd", double(1e-40))).toBe(4);
  expect(call("__fpclassifyd", double(5e-324))).toBe(5);
  expect(call("__fpclassifyf", [floatWord(2 ** -126)])).toBe(4);
  expect(call("__fpclassifyd", double(2 ** -1022))).toBe(4);
});

test("the pi functions are exact at multiples of a half, and exp10 at whole numbers", () => {
  const d = (name: string, x: number): number => asDouble(call(name, double(x)));
  expect([0.5, 1.5, 2.5, -0.5, 1e15 + 0.5].map((x) => d("__sinpi", x))).toEqual([1, -1, 1, -1, 1]);
  expect([1, -1, 3, -0].map((x) => d("__sinpi", x))).toEqual([0, -0, 0, -0]);
  expect([0, 1, 2, 0.5, 1.5, -1].map((x) => d("__cospi", x))).toEqual([1, -1, 1, 0, 0, -1]);
  expect(d("__sinpi", 1 / 6)).toBeCloseTo(0.5, 15);
  expect(d("__cospi", 2 / 3)).toBeCloseTo(-0.5, 15);
  expect(d("__tanpi", 0.25)).toBeCloseTo(1, 15);
  expect(d("__tanpi", 0.5)).toBe(Infinity);
  expect(d("__sinpi", Infinity)).toBeNaN();
  expect([-5, 0, 22, 308, 309, -400].map((x) => d("__exp10", x))).toEqual([
    1e-5,
    1,
    1e22,
    1e308,
    Infinity,
    0,
  ]);
  expect(d("__exp10", 0.5)).toBeCloseTo(Math.sqrt(10), 14);
  expect(asFloat(call("__exp10f", [floatWord(2)]))).toBe(100);
});

test("pow answers 1 where C does and JavaScript does not", () => {
  const pow = (x: number, y: number): number => asDouble(call("pow", [...double(x), ...double(y)]));
  expect(pow(1, NaN)).toBe(1);
  expect(pow(1, Infinity)).toBe(1);
  expect(pow(-1, -Infinity)).toBe(1);
  expect(pow(NaN, 0)).toBe(1);
  expect(pow(-1, NaN)).toBeNaN();
  expect(pow(2, 10)).toBe(1024);
});

test("reentrant lgamma stores its sign through the pointer", () => {
  const memory = new Uint8Array(64);
  const { funcs } = libmMemoryImports(
    {
      read: (pointer, size) => memory.subarray(pointer, pointer + size),
      write: (pointer, bytes) => memory.set(bytes, pointer),
    },
    { zero: () => 0 },
  );
  const sign = () => new DataView(memory.buffer).getInt32(16, true);
  const run = (name: string, args: number[]) => funcs[name]?.((index) => args[index] ?? 0) ?? 0;
  expect(asDouble(run("_lgamma_r", [...double(-0.5), 16]))).toBeCloseTo(1.2655121234846454, 12);
  expect(sign()).toBe(-1);
  expect(asFloat(run("_lgammaf_r", [floatWord(5), 16]))).toBeCloseTo(Math.log(24), 5);
  expect(sign()).toBe(1);
});

test("64-bit shifts take the low byte of the count, as ARM's register shifts do", () => {
  const value = 0x8000_0000_1234_5678n,
    shifts = ["__ashldi3", "__lshrdi3", "__ashrdi3"],
    results = (count: number) => shifts.map((name) => call(name, [...wide(value), count]));
  expect(results(0)).toEqual([value, value, value]);
  expect(results(32)).toEqual([0x1234_5678_0000_0000n, 0x8000_0000n, 0xffff_ffff_8000_0000n]);
  expect(results(63)).toEqual([0n, 1n, 0xffff_ffff_ffff_ffffn]);
  // 255 shifts everything out; 256 has a low byte of 0 and shifts nothing.
  expect(results(0xffff_ffff)).toEqual([0n, 0n, 0xffff_ffff_ffff_ffffn]);
  expect(results(256)).toEqual([value, value, value]);
});

test("compiler-rt's 64-bit helpers", () => {
  const minus = wide(-5n);
  expect(call("__ashldi3", [...wide(3n), 40])).toBe(3n << 40n);
  expect(call("__lshrdi3", [...minus, 60])).toBe(15n);
  expect(call("__ashrdi3", [...minus, 1])).toBe(BigInt.asUintN(64, -3n));
  expect(call("__muldi3", [...minus, ...wide(7n)])).toBe(BigInt.asUintN(64, -35n));
  expect(call("__negdi2", minus)).toBe(5n);
  expect(call("__cmpdi2", [...minus, ...wide(1n)])).toBe(0);
  expect(call("__ucmpdi2", [...minus, ...wide(1n)])).toBe(2);
  expect(call("__cmpdi2", [...minus, ...minus])).toBe(1);
  expect(call("__clzsi2", [1])).toBe(31);
  expect(call("__clzdi2", wide(1n << 40n))).toBe(23);
  expect(call("__ctzdi2", wide(1n << 40n))).toBe(40);
  expect(call("__ffsdi2", wide(0n))).toBe(0);
  expect(call("__ffsdi2", wide(8n))).toBe(4);
  expect(call("__popcountsi2", [0xf0f0_0001])).toBe(9);
  expect(call("__paritydi2", wide(7n))).toBe(1);
  expect(call("__bswapsi2", [0x1122_3344])).toBe(0x4433_2211);
  expect(call("__bswapdi2", wide(0x0102030405060708n))).toBe(0x0807060504030201n);
});

test("integer powers", () => {
  expect(asDouble(call("__powidf2", [...double(2), 10]))).toBe(1024);
  expect(asDouble(call("__powidf2", [...double(2), -2]))).toBe(0.25);
  expect(asFloat(call("__powisf2", [floatWord(-3), 3]))).toBe(-27);
  expect(asDouble(call("__powidf2", [...double(0), 0]))).toBe(1);
});

test("every half-precision number survives a round trip, and others round to the nearest", () => {
  for (let bits = 0; bits < 0x1_0000; bits++) {
    const value = halfValue(bits);
    if (!Number.isNaN(value)) expect(halfBits(value)).toBe(bits);
  }
  expect(halfBits(NaN)).toBe(0x7e00);
  expect([65_519, 65_520, 1e9, -1e9].map(halfBits)).toEqual([0x7bff, 0x7c00, 0x7c00, 0xfc00]);
  // Halfway cases go to the even neighbour.
  expect([1 + 2 ** -11, 1 + 3 * 2 ** -11, 2 ** -25].map(halfBits)).toEqual([0x3c00, 0x3c02, 0]);
  expect(asFloat(call("__gnu_h2f_ieee", [0xffff_3c00]))).toBe(1);
  expect(call("__gnu_f2h_ieee", [floatWord(-2)])).toBe(0xc000);
});
