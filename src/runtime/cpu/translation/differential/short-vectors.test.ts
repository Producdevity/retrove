import { describe, expect, test } from "vite-plus/test";
import { randomState } from "./cpu-state";
import { Random } from "./random";
import { TranslatedCpu } from "./subject";

/**
 * Short vectors of VFPv2 (ARM Architecture Reference Manual, "VFP vector operation support"), which Unicorn refuses.
 * The registers each element uses are written out from the manual's rules.
 */
const Start = 0x10_0000;
const WriteStatus = 0xeee11a10;
const mode = (length: number, stride: 1 | 2) =>
  ((length - 1) << 16) | (stride === 2 ? 0x300000 : 0);

type Element = readonly number[];
type Apply = (d: number, n: number, m: number) => number;
interface Case {
  readonly text: string;
  readonly word: number;
  readonly mode: number;
  /** Destination and operands of every element. */
  readonly elements: readonly Element[];
  readonly apply: Apply;
}
const add: Apply = (_, n, m) => n + m;
const subtract: Apply = (_, n, m) => n - m;
const multiply: Apply = (_, n, m) => n * m;
const line = (
  text: string,
  word: number,
  at: number,
  apply: Apply,
  elements: readonly Element[],
) => ({
  text,
  word,
  mode: at,
  apply,
  elements,
});

const Singles: readonly Case[] = [
  line("vadd.f32 s8, s16, s24", 0xee384a0c, mode(1, 1), add, [[8, 16, 24]]),
  line(
    "vadd.f32 s8, s16, s24",
    0xee384a0c,
    mode(8, 1),
    add,
    [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [8 + k, 16 + k, 24 + k]),
  ),
  line("vadd.f32 s14, s22, s30", 0xee3b7a0f, mode(4, 1), add, [
    [14, 22, 30],
    [15, 23, 31],
    [8, 16, 24],
    [9, 17, 25],
  ]),
  line("vadd.f32 s15, s16, s23", 0xee787a2b, mode(3, 1), add, [
    [15, 16, 23],
    [8, 17, 16],
    [9, 18, 17],
  ]),
  line("vmul.f32 s8, s16, s1", 0xee284a20, mode(4, 1), multiply, [
    [8, 16, 1],
    [9, 17, 1],
    [10, 18, 1],
    [11, 19, 1],
  ]),
  line("vsub.f32 s1, s16, s24", 0xee780a4c, mode(8, 1), subtract, [[1, 16, 24]]),
  line("vmla.f32 s8, s17, s25", 0xee084aac, mode(4, 2), (d, n, m) => d + n * m, [
    [8, 17, 25],
    [10, 19, 27],
    [12, 21, 29],
    [14, 23, 31],
  ]),
  line("vneg.f32 s8, s16", 0xeeb14a48, mode(2, 1), (_, n) => -n, [
    [8, 16],
    [9, 17],
  ]),
  line("vmov.f32 s12, s3", 0xeeb06a61, mode(3, 1), (_, n) => n, [
    [12, 3],
    [13, 3],
    [14, 3],
  ]),
  line("vmov.f32 s8, #2.0", 0xeeb04a00, mode(3, 2), () => 2, [[8], [10], [12]]),
];
const Doubles: readonly Case[] = [
  line("vmul.f64 d4, d8, d12", 0xee284b0c, mode(4, 1), multiply, [
    [4, 8, 12],
    [5, 9, 13],
    [6, 10, 14],
    [7, 11, 15],
  ]),
  line("vadd.f64 d6, d11, d1", 0xee3b6b01, mode(3, 1), add, [
    [6, 11, 1],
    [7, 8, 1],
    [4, 9, 1],
  ]),
  line("vsub.f64 d17, d8, d12", 0xee781b4c, mode(4, 1), subtract, [[17, 8, 12]]),
  line("vadd.f64 d21, d25, d28", 0xee795bac, mode(2, 2), add, [
    [21, 25, 28],
    [23, 27, 30],
  ]),
  line("vabs.f64 d4, d9", 0xeeb04bc9, mode(2, 1), (_, n) => Math.abs(n), [
    [4, 9],
    [5, 10],
  ]),
];

/** Writes FPSCR and runs the instruction; returns the registers before and after. */
async function run(word: number, fpscr: number, registers: Float32Array | Float64Array) {
  const code = new Uint8Array(0x1000);
  new Uint32Array(code.buffer).set([WriteStatus, word]);
  const runs = await new TranslatedCpu(Start, code).load([{ start: Start, end: Start + 8 }]);
  const runner = runs.get(Start);
  if (!runner) throw new Error("Unsupported instruction");
  const before = randomState(new Random(3), "integer");
  before.core[1] = fpscr;
  new Uint8Array(before.lanes.buffer).set(new Uint8Array(registers.buffer));
  return runner(before).lanes.buffer;
}
const value = (_: unknown, k: number) => (k % 3 ? 1 : -1) * (k * 3 + 0.5);
function expected(registers: Float32Array | Float64Array, c: Case) {
  for (const [d = 0, n = 0, m = 0] of c.elements)
    registers[d] = c.apply(registers[d] ?? 0, registers[n] ?? 0, registers[m] ?? 0);
  return registers;
}
const name = (c: Case): [string, Case] => [`${c.text} with FPSCR 0x${c.mode.toString(16)}`, c];

describe("short vectors", () => {
  test.each(Singles.map(name))("%s", async (_, c) => {
    const registers = Float32Array.from({ length: 64 }, value),
      after = await run(c.word, c.mode, registers);
    expect(new Float32Array(after)).toEqual(expected(registers, c));
  });
  test.each(Doubles.map(name))("%s", async (_, c) => {
    const registers = Float64Array.from({ length: 32 }, value),
      after = await run(c.word, c.mode, registers);
    expect(new Float64Array(after)).toEqual(expected(registers, c));
  });
});
