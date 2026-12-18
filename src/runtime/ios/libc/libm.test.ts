import { describe, expect, test } from "vite-plus/test";
import { doubleWide, floatWord } from "./float-words";
import { libmMemoryImports } from "./libm-memory";
import { pureMathImports } from "./pure-math";
import { read32 } from "../../memory/guest-memory";

const table = pureMathImports();
const view = new DataView(new ArrayBuffer(8));

const double = (x: number): number[] => {
  view.setFloat64(0, x, true);
  return [view.getUint32(0, true), view.getUint32(4, true)];
};
const single = (x: number): number[] => [floatWord(x)];

function run(name: string, args: readonly number[]): number | bigint {
  const call = table[`_${name}`];
  if (!call) throw new Error(`missing _${name}`);
  return call((index) => args[index] ?? 0);
}
function asDouble(value: number | bigint): number {
  view.setBigUint64(0, BigInt(value), true);
  return view.getFloat64(0, true);
}
function asFloat(value: number | bigint): number {
  view.setUint32(0, Number(value), true);
  return view.getFloat32(0, true);
}
const d = (name: string, ...args: number[]): number => asDouble(run(name, args.flatMap(double)));
const f = (name: string, ...args: number[]): number =>
  asFloat(run(`${name}f`, args.flatMap(single)));
const l = (name: string, ...args: number[]): number =>
  asDouble(run(`${name}l`, args.flatMap(double)));

describe("single-argument libm", () => {
  test.each([
    ["acosh", 2, Math.acosh(2)],
    ["asinh", 1, Math.asinh(1)],
    ["atanh", 0.5, Math.atanh(0.5)],
    ["cbrt", -27, -3],
    ["expm1", 1e-10, Math.expm1(1e-10)],
    ["log1p", 1e-10, Math.log1p(1e-10)],
    ["log2", 8, 3],
    ["exp2", 10, 1024],
    ["trunc", -2.7, -2],
    ["rint", 2.5, 2],
    ["rint", 3.5, 4],
    ["nearbyint", -0.4, -0],
    ["logb", 0.1, -4],
    ["round", 2.5, 3],
  ])("%s(%d)", (name, input, expected) => {
    expect(d(name, input)).toBe(expected);
    expect(l(name, input)).toBe(expected);
    expect(f(name, input)).toBe(Math.fround(expected));
  });

  test("long double variants of the existing functions", () => {
    expect(l("sin", 1)).toBe(Math.sin(1));
    expect(l("fmod", 7, 4)).toBe(3);
    expect(l("floor", -1.5)).toBe(-2);
  });

  test("erf and erfc match reference values to 1e-14", () => {
    const reference: readonly [number, number, number][] = [
      [0.1, 0.1124629160182849, 0.8875370839817152],
      [0.5, 0.5204998778130465, 0.4795001221869535],
      [1, 0.8427007929497149, 0.15729920705028513],
      [2, 0.9953222650189527, 0.004677734981047266],
      [3, 0.9999779095030014, 2.209049699858544e-5],
      [5, 0.9999999999984626, 1.5374597944280347e-12],
    ];
    for (const [x, erf, erfc] of reference) {
      expect(Math.abs(d("erf", x) - erf)).toBeLessThan(1e-14);
      expect(Math.abs(d("erf", -x) + erf)).toBeLessThan(1e-14);
      expect(Math.abs(d("erfc", x) / erfc - 1)).toBeLessThan(1e-12);
      expect(Math.abs(d("erfc", -x) - (2 - erfc))).toBeLessThan(1e-14);
    }
    expect(Object.is(d("erf", -0), -0)).toBe(true);
    expect(d("erf", Infinity)).toBe(1);
    expect(d("erfc", Infinity)).toBe(0);
    expect(d("erfc", -Infinity)).toBe(2);
    expect(d("erf", NaN)).toBeNaN();
  });

  test("tgamma is exact on integers and accurate between them", () => {
    expect(d("tgamma", 1)).toBe(1);
    expect(d("tgamma", 6)).toBe(120);
    expect(d("tgamma", 171)).toBe(7.257415615307994e306);
    expect(d("tgamma", 172)).toBe(Infinity);
    expect(Math.abs(d("tgamma", 0.5) / Math.sqrt(Math.PI) - 1)).toBeLessThan(1e-14);
    expect(Math.abs(d("tgamma", -1.5) / 2.363271801207355 - 1)).toBeLessThan(1e-14);
    expect(Math.abs(d("tgamma", 10.5) / 1133278.388948785 - 1)).toBeLessThan(1e-13);
    expect(d("tgamma", 0)).toBe(Infinity);
    expect(d("tgamma", -0)).toBe(-Infinity);
    expect(d("tgamma", -2)).toBeNaN();
    expect(d("tgamma", -Infinity)).toBeNaN();
  });
});

describe("two- and three-argument libm", () => {
  test("copysign, fdim, hypot, nextafter", () => {
    expect(d("copysign", 3, -0)).toBe(-3);
    expect(f("copysign", -3, 1)).toBe(3);
    expect(d("fdim", 5, 3)).toBe(2);
    expect(d("fdim", 3, 5)).toBe(0);
    expect(d("fdim", NaN, 5)).toBeNaN();
    expect(d("hypot", 3, 4)).toBe(5);
    expect(d("nextafter", 1, 2)).toBe(1 + Number.EPSILON);
    expect(d("nextafter", 1, 0)).toBe(1 - Number.EPSILON / 2);
    expect(d("nextafter", 0, -1)).toBe(-Number.MIN_VALUE);
    expect(d("nextafter", -1, -2)).toBe(-1 - Number.EPSILON);
    expect(d("nextafter", 1, 1)).toBe(1);
    expect(f("nextafter", 1, 2)).toBe(1 + 2 ** -23);
    expect(f("nextafter", 0, 1)).toBe(2 ** -149);
    expect(f("nextafter", -1, 0)).toBe(-1 + 2 ** -24);
    expect(asFloat(run("nexttowardf", [...single(1), 0, ...double(2)]))).toBe(1 + 2 ** -23);
  });

  test("complex parts are read from consecutive argument slots", () => {
    expect(d("cabs", 3, 4)).toBe(5);
    expect(f("cabs", 3, 4)).toBe(5);
    expect(l("cabs", 5, 12)).toBe(13);
    expect(d("carg", 0, 1)).toBe(Math.PI / 2);
    expect(d("creal", 7, 8)).toBe(7);
    expect(f("cimag", 7, 8)).toBe(8);
  });

  test("remainder rounds the quotient to even", () => {
    expect(d("remainder", 5, 2)).toBe(1);
    expect(d("remainder", 7, 2)).toBe(-1);
    expect(d("remainder", -7, 2)).toBe(1);
    expect(d("remainder", 6.5, 2)).toBe(0.5);
    const rest = 1e300 % 3;
    expect(d("remainder", 1e300, 3)).toBe(rest > 1.5 ? rest - 3 : rest);
    expect(Object.is(d("remainder", -4, 2), -0)).toBe(true);
    expect(d("remainder", 1, 0)).toBeNaN();
    expect(d("remainder", Infinity, 1)).toBeNaN();
    expect(d("remainder", 3, Infinity)).toBe(3);
    expect(f("remainder", 10, 3)).toBe(1);
  });

  test("fma rounds once", () => {
    const tiny = 2 ** -60;
    expect(d("fma", 1 + 2 ** -30, 1 - 2 ** -30, -1)).toBe(-(2 ** -60));
    expect((1 + 2 ** -30) * (1 - 2 ** -30) - 1).toBe(0);
    expect(d("fma", 2, 3, 4)).toBe(10);
    expect(d("fma", 0, Infinity, 1)).toBeNaN();
    expect(d("fma", Infinity, 2, -Infinity)).toBeNaN();
    expect(d("fma", 1e308, 10, -1e308)).toBe(Infinity);
    expect(d("fma", 1e308, 1.5, -1e308)).toBe(5e307);
    expect(d("fma", tiny, tiny, 0)).toBe(tiny * tiny);
    expect(d("fma", 3, 0.1, -0.30000000000000004)).toBe(-2.7755575615628914e-17);
    expect(f("fma", 2 ** 12 + 1, 2 ** 12 + 1, -(2 ** 24))).toBe(2 ** 13 + 1);
    expect(d("fma", 1, 1, -1)).toBe(0);
  });
});

describe("integer results", () => {
  test("ilogb", () => {
    expect(run("ilogb", double(8))).toBe(3);
    expect(run("ilogb", double(0.1))).toBe(-4);
    expect(run("ilogb", double(Number.MIN_VALUE))).toBe(-1074);
    expect(run("ilogbf", single(2 ** -149))).toBe(-149);
    expect(Number(run("ilogb", double(0))) | 0).toBe(-0x8000_0000);
    expect(Number(run("ilogb", double(NaN))) | 0).toBe(-0x8000_0000);
    expect(run("ilogb", double(Infinity))).toBe(0x7fff_ffff);
  });

  test("lrint and lround saturate to 32 bits; ll variants return r0:r1", () => {
    expect(Number(run("lrint", double(2.5))) | 0).toBe(2);
    expect(Number(run("lrint", double(-3.5))) | 0).toBe(-4);
    expect(Number(run("lround", double(2.5))) | 0).toBe(3);
    expect(Number(run("lround", double(-2.5))) | 0).toBe(-3);
    expect(Number(run("lround", double(1e12))) | 0).toBe(0x7fff_ffff);
    expect(Number(run("lround", double(NaN))) | 0).toBe(0);
    expect(Number(run("lrintf", single(-0.5))) | 0).toBe(0);
    expect(run("llround", double(-1e12))).toBe(BigInt.asUintN(64, -1_000_000_000_000n));
    expect(run("llrint", double(0.5))).toBe(0n);
    expect(run("llrintf", single(3e9))).toBe(3_000_000_000n);
    expect(run("llroundl", double(2.5))).toBe(3n);
  });

  test("scalbn and scalbln", () => {
    expect(asDouble(run("scalbn", [...double(3), 4]))).toBe(48);
    expect(asDouble(run("scalbn", [...double(1), 1100]))).toBe(Infinity);
    expect(asDouble(run("scalbln", [...double(1), 0xffff_fffe]))).toBe(0.25);
    expect(asFloat(run("scalbnf", [...single(1.5), 3]))).toBe(12);
  });
});

describe("memory-backed libm", () => {
  function memory() {
    const bytes = new Uint8Array(0x1000);
    const cpu = {
      read: (address: number, size: number) => bytes.slice(address, address + size),
      write: (address: number, data: Uint8Array) => bytes.set(data, address),
    };
    let next = 0x100;
    const heap = {
      zero: (size: number) => {
        const address = next;
        next += size;
        return address;
      },
    };
    return { cpu, ...libmMemoryImports(cpu, heap) };
  }

  test("remquo stores the signed low quotient bits", () => {
    const { cpu, funcs } = memory();
    const call = (name: string, args: readonly number[]) => {
      const fn = funcs[name];
      if (!fn) throw new Error(name);
      return fn((index) => args[index] ?? 0);
    };
    const pointer = 0x800;
    expect(asDouble(call("_remquo", [...double(10), ...double(3), pointer]))).toBe(1);
    expect(read32(cpu, pointer) | 0).toBe(3);
    expect(asDouble(call("_remquo", [...double(-10), ...double(3), pointer]))).toBe(-1);
    expect(read32(cpu, pointer) | 0).toBe(-3);
    expect(asDouble(call("_remquo", [...double(10), ...double(-3), pointer]))).toBe(1);
    expect(read32(cpu, pointer) | 0).toBe(-3);
    expect(asDouble(call("_remquo", [...double(80), ...double(3), pointer]))).toBe(-1);
    expect(read32(cpu, pointer) | 0).toBe(27 & 7);
    expect(asFloat(call("_remquof", [floatWord(7), floatWord(2), pointer]))).toBe(-1);
    expect(read32(cpu, pointer) | 0).toBe(4);
  });

  test("lgamma returns ln|gamma| and sets signgam", () => {
    const { cpu, funcs, data } = memory();
    const signgam = data.get("_signgam") ?? 0;
    const lgamma = (x: number): number => {
      const fn = funcs["_lgamma"];
      if (!fn) throw new Error("lgamma");
      return asDouble(fn((index) => double(x)[index] ?? 0));
    };
    expect(Math.abs(lgamma(10) - Math.log(362880))).toBeLessThan(1e-13);
    expect(read32(cpu, signgam)).toBe(1);
    expect(lgamma(1)).toBe(0);
    expect(Math.abs(lgamma(-1.5) - Math.log(2.363271801207355))).toBeLessThan(1e-13);
    expect(read32(cpu, signgam) | 0).toBe(1);
    expect(Math.abs(lgamma(-0.5) - Math.log(3.5449077018110318))).toBeLessThan(1e-13);
    expect(read32(cpu, signgam) | 0).toBe(-1);
    expect(lgamma(-2)).toBe(Infinity);
    expect(doubleWide(lgamma(Infinity))).toBe(doubleWide(Infinity));
  });
});
