import { describe, expect, test } from "vite-plus/test";
import {
  armSaturate,
  armSaturate16,
  armSaturating,
  packThumb,
  thumbSaturate,
  thumbSaturate16,
  thumbSaturating,
  type Halfwords,
  type SaturatingOpName,
  type Shifted,
} from "./saturate-encoding";
import { ReturnArm, ReturnThumb, machine } from "./test-machine";

const Rd = 2,
  Rn = 0,
  Rm = 1;
const Ge = 0b1010;
const Operands = [
  0, 1, 2, 0xff, 0x100, 0x7fff, 0x8000, 0xffff, 0x10000, 0x12345678, 0x3fffffff, 0x40000000,
  0x7ffffffe, 0x7fffffff, 0x80000000, 0x80000001, 0xbfffffff, 0xc0000000, 0xedcba988, 0xffff7fff,
  0xffff8000, 0xffffff00, 0xfffffffe, 0xffffffff,
];
/** Pairs of 16-bit lanes that straddle every width boundary, each half signed. */
const HalfPairs = [
  0, 0x00010001, 0xffffffff, 0x7fff8000, 0x80007fff, 0x7fff7fff, 0x80008000, 0x0100ff00, 0x00ff0100,
  0x00800080, 0xff80ff80, 0x12345678, 0xfedcba98, 0x00010000, 0x0000ffff, 0x40004000,
];
const Immediates = {
  signed: [1, 2, 3, 8, 15, 16, 17, 24, 31, 32],
  unsigned: [0, 1, 2, 7, 8, 15, 16, 24, 30, 31],
};

const lanes = (value: bigint) => [BigInt.asIntN(16, value), BigInt.asIntN(16, value >> 16n)];
const clampTo = (value: bigint, low: bigint, high: bigint) =>
  value < low ? low : value > high ? high : value;
const limits = (signed: boolean, width: number) =>
  signed
    ? { low: -(1n << BigInt(width - 1)), high: (1n << BigInt(width - 1)) - 1n }
    : { low: 0n, high: (1n << BigInt(width)) - 1n };

/** SSAT and USAT on unbounded integers: the shift is a 32-bit operation, the saturation is not. */
function saturate(rn: number, signed: boolean, width: number, { asr, amount }: Shifted) {
  const source = BigInt.asIntN(32, BigInt(rn));
  const value = asr ? source >> BigInt(amount) : BigInt.asIntN(32, source << BigInt(amount));
  const { low, high } = limits(signed, width);
  const result = clampTo(value, low, high);
  return { result: Number(BigInt.asUintN(32, result)), saturated: result !== value };
}

function saturate16(rn: number, signed: boolean, width: number) {
  const { low, high } = limits(signed, width);
  const source = lanes(BigInt(rn));
  const results = source.map((lane) => clampTo(lane, low, high));
  const [first = 0n, second = 0n] = results;
  return {
    result: Number(BigInt.asUintN(16, first) | (BigInt.asUintN(16, second) << 16n)),
    saturated: results.some((lane, k) => lane !== source[k]),
  };
}

const Int32 = { low: -(1n << 31n), high: (1n << 31n) - 1n };
function saturating(op: SaturatingOpName, rn: number, rm: number) {
  const n = BigInt.asIntN(32, BigInt(rn)),
    m = BigInt.asIntN(32, BigInt(rm));
  const doubled = op === "qdadd" || op === "qdsub" ? clampTo(2n * n, Int32.low, Int32.high) : n;
  const exact = op === "qadd" || op === "qdadd" ? m + doubled : m - doubled;
  const result = clampTo(exact, Int32.low, Int32.high);
  return {
    result: Number(BigInt.asUintN(32, result)),
    saturated: doubled !== (op === "qdadd" || op === "qdsub" ? 2n * n : n) || result !== exact,
  };
}

/** A translated function of one instruction, as ARM or as Thumb-2. */
const arm = (word: number) => machine([word, ReturnArm], false);
const thumb = (halves: Halfwords) => machine([packThumb(halves), ReturnThumb], true);

type Run = Awaited<ReturnType<typeof arm>>;

/** Checks every operand twice, from Q clear and from Q already set. */
function expectSaturation(
  run: Run,
  operands: readonly number[],
  model: (operand: number) => { result: number; saturated: boolean },
) {
  for (const operand of operands) {
    const { result, saturated } = model(operand);
    const fresh = run({ [Rn]: operand }, Ge, 0);
    expect([operand, fresh.registers[Rd], fresh.q, fresh.ge]).toEqual([
      operand,
      result,
      saturated ? 1 : 0,
      Ge,
    ]);
    const sticky = run({ [Rn]: operand }, Ge, 1);
    expect([operand, sticky.registers[Rd], sticky.q]).toEqual([operand, result, 1]);
    expect(sticky.registers[Rn]).toBe(operand);
  }
}

describe("SSAT and USAT execution", () => {
  test("USAT r3, #4, r3 (the Black Ops Zombies instruction, e6e43013)", async () => {
    const run = await arm(0xe6e43013);
    expect(run({ 3: 100 }).registers[3]).toBe(15);
    expect(run({ 3: 100 }).q).toBe(1);
    expect(run({ 3: 7 }).registers[3]).toBe(7);
    expect(run({ 3: 7 }).q).toBe(0);
    expect(run({ 3: 15 }).q).toBe(0);
    expect(run({ 3: 16 }).registers[3]).toBe(15);
    expect(run({ 3: 0xfffffffb }).registers[3]).toBe(0);
    expect(run({ 3: 0xfffffffb }).q).toBe(1);
    expect(run({ 3: 7 }, 0, 1).q).toBe(1);
  });

  describe.each([
    ["signed", true],
    ["unsigned", false],
  ] as const)("%s without a shift", (_, signed) => {
    const widths = signed
      ? Array.from({ length: 32 }, (__, k) => k + 1)
      : Array.from({ length: 32 }, (__, k) => k);
    test.each(widths)("ARM width %i", async (width) => {
      const shift = { asr: false, amount: 0 };
      const run = await arm(armSaturate(signed, signed ? width - 1 : width, Rd, Rn, shift));
      expectSaturation(run, Operands, (n) => saturate(n, signed, width, shift));
    });
    test.each(widths)("Thumb width %i", async (width) => {
      const shift = { asr: false, amount: 0 };
      const run = await thumb(thumbSaturate(signed, signed ? width - 1 : width, Rd, Rn, shift));
      expectSaturation(run, Operands, (n) => saturate(n, signed, width, shift));
    });
  });

  describe.each([
    ["signed", true],
    ["unsigned", false],
  ] as const)("%s with a shifted source", (_, signed) => {
    const shifts = (thumbForm: boolean): Shifted[] => [
      { asr: false, amount: 1 },
      { asr: false, amount: 8 },
      { asr: false, amount: 31 },
      { asr: true, amount: 1 },
      { asr: true, amount: 8 },
      { asr: true, amount: 31 },
      ...(thumbForm ? [] : [{ asr: true, amount: 32 }]),
    ];
    const widths = signed ? Immediates.signed : Immediates.unsigned;
    test.each(widths)("ARM width %i", async (width) => {
      for (const shift of shifts(false)) {
        const run = await arm(armSaturate(signed, signed ? width - 1 : width, Rd, Rn, shift));
        expectSaturation(run, Operands, (n) => saturate(n, signed, width, shift));
      }
    });
    test.each(widths)("Thumb width %i", async (width) => {
      for (const shift of shifts(true)) {
        const run = await thumb(thumbSaturate(signed, signed ? width - 1 : width, Rd, Rn, shift));
        expectSaturation(run, Operands, (n) => saturate(n, signed, width, shift));
      }
    });
  });

  test("a saturating shift result is checked after the left shift wraps to 32 bits", async () => {
    // ssat r2, #16, r0, lsl #16: 0x00018000 << 16 wraps to 0x80000000, which saturates
    const shift = { asr: false, amount: 16 };
    const run = await arm(armSaturate(true, 15, Rd, Rn, shift));
    expect(run({ [Rn]: 0x00018000 }).q).toBe(1);
    expect(run({ [Rn]: 0x00018000 }).registers[Rd]).toBe(0xffff8000);
    expect(run({ [Rn]: 0x00000001 }).registers[Rd]).toBe(0x7fff);
    expect(run({ [Rn]: 0 })).toMatchObject({ q: 0 });
  });

  test("Q is sticky: a later instruction that does not saturate leaves it set", async () => {
    // usat r3, #4, r3; usat r4, #31, r4
    const run = await machine(
      [
        armSaturate(false, 4, 3, 3, { asr: false, amount: 0 }),
        armSaturate(false, 31, 4, 4, { asr: false, amount: 0 }),
        ReturnArm,
      ],
      false,
    );
    const saturated = run({ 3: 100, 4: 1 });
    expect([saturated.registers[3], saturated.registers[4], saturated.q]).toEqual([15, 1, 1]);
    const clean = run({ 3: 3, 4: 1 });
    expect([clean.registers[3], clean.registers[4], clean.q]).toEqual([3, 1, 0]);
  });

  test("a destination that aliases the source works", async () => {
    const run = await arm(armSaturate(true, 7, Rn, Rn, { asr: false, amount: 0 }));
    expect(run({ [Rn]: 0x1234 }).registers[Rn]).toBe(0x7f);
    expect(run({ [Rn]: 0xffffe000 }).registers[Rn]).toBe(0xffffff80);
  });

  test("a condition that fails leaves the destination and Q alone", async () => {
    // usateq r2, #4, r0 with Z clear
    const run = await arm(armSaturate(false, 4, Rd, Rn, { asr: false, amount: 0 }, 0));
    const outcome = run({ [Rn]: 100, [Rd]: 77 });
    expect([outcome.registers[Rd], outcome.q]).toEqual([77, 0]);
  });
});

describe("SSAT16 and USAT16 execution", () => {
  describe.each([
    ["signed", true, 1],
    ["unsigned", false, 0],
  ] as const)("%s", (_, signed, first) => {
    const widths = Array.from({ length: 16 }, (__, k) => k + first);
    test.each(widths)("ARM width %i", async (width) => {
      const run = await arm(armSaturate16(signed, signed ? width - 1 : width, Rd, Rn));
      expectSaturation(run, HalfPairs, (n) => saturate16(n, signed, width));
    });
    test.each(widths)("Thumb width %i", async (width) => {
      const run = await thumb(thumbSaturate16(signed, signed ? width - 1 : width, Rd, Rn));
      expectSaturation(run, HalfPairs, (n) => saturate16(n, signed, width));
    });
  });

  test("saturates the two halves independently and only the saturated half changes", async () => {
    // ssat16 r2, #8, r0
    const run = await arm(armSaturate16(true, 7, Rd, Rn));
    expect(run({ [Rn]: 0x007f0100 })).toMatchObject({ q: 1 });
    expect(run({ [Rn]: 0x007f0100 }).registers[Rd]).toBe(0x007f007f);
    expect(run({ [Rn]: 0x80007f7f }).registers[Rd]).toBe(0xff80007f);
    expect(run({ [Rn]: 0x007fff80 }).q).toBe(0);
    // usat16 r2, #8, r0 treats both halves as signed
    const unsigned = await arm(armSaturate16(false, 8, Rd, Rn));
    expect(unsigned({ [Rn]: 0xffff0100 }).registers[Rd]).toBe(0x000000ff);
    expect(unsigned({ [Rn]: 0x00ff00ff }).q).toBe(0);
  });
});

const Names: readonly SaturatingOpName[] = ["qadd", "qsub", "qdadd", "qdsub"];

describe("QADD, QSUB, QDADD and QDSUB execution", () => {
  describe.each([
    ["ARM", false],
    ["Thumb", true],
  ] as const)("%s", (_, isThumb) => {
    test.each(Names)("%s matches the model and only ever sets Q", async (name) => {
      const run = await (isThumb
        ? thumb(thumbSaturating(name, Rd, Rn, Rm))
        : arm(armSaturating(name, Rd, Rn, Rm)));
      for (const rn of Operands)
        for (const rm of Operands) {
          const { result, saturated } = saturating(name, rn, rm);
          const fresh = run({ [Rn]: rn, [Rm]: rm }, Ge, 0);
          expect([rn, rm, fresh.registers[Rd], fresh.q, fresh.ge]).toEqual([
            rn,
            rm,
            result,
            saturated ? 1 : 0,
            Ge,
          ]);
          const sticky = run({ [Rn]: rn, [Rm]: rm }, Ge, 1);
          expect([sticky.registers[Rd], sticky.q]).toEqual([result, 1]);
          expect([fresh.registers[Rn], fresh.registers[Rm]]).toEqual([rn, rm]);
        }
    });
  });

  test.each([
    ["qadd", 0x7fffffff, 1, 0x7fffffff, 1],
    ["qadd", 0x80000000, 0xffffffff, 0x80000000, 1],
    ["qadd", 5, 0xfffffffb, 0, 0],
    ["qsub", 0x7fffffff, 0xffffffff, 0x7fffffff, 1],
    ["qsub", 0x7ffffffe, 0xffffffff, 0x7fffffff, 0],
    ["qsub", 0x80000000, 1, 0x80000000, 1],
    ["qdadd", 0, 0x40000000, 0x7fffffff, 1],
    ["qdadd", 0, 0x3fffffff, 0x7ffffffe, 0],
    ["qdadd", 0x7fffffff, 0x3fffffff, 0x7fffffff, 1],
    ["qdsub", 0, 0xc0000000, 0x7fffffff, 1],
    ["qdsub", 0, 0xc0000001, 0x7ffffffe, 0],
    ["qdsub", 0, 0x40000000, 0x80000001, 1],
    ["qdsub", 0, 0x7fffffff, 0x80000001, 1],
    ["qdsub", 0x80000000, 1, 0x80000000, 1],
  ] as const)("%s(rm=%i, rn=%i) = %i with Q %i", async (name, rm, rn, result, q) => {
    for (const run of [
      await arm(armSaturating(name, Rd, Rn, Rm)),
      await thumb(thumbSaturating(name, Rd, Rn, Rm)),
    ]) {
      const outcome = run({ [Rn]: rn, [Rm]: rm });
      expect([outcome.registers[Rd], outcome.q]).toEqual([result, q]);
    }
  });

  test("a destination that aliases rn or rm keeps both sources", async () => {
    const intoRn = await arm(armSaturating("qadd", Rn, Rn, Rm));
    expect(intoRn({ [Rn]: 0x7fffffff, [Rm]: 5 }).registers[Rn]).toBe(0x7fffffff);
    expect(intoRn({ [Rn]: 0x7fffffff, [Rm]: 5 }).q).toBe(1);
    const intoRm = await arm(armSaturating("qdsub", Rm, Rn, Rm));
    expect(intoRm({ [Rn]: 3, [Rm]: 10 }).registers[Rm]).toBe(4);
    const same = await arm(armSaturating("qdadd", Rd, Rn, Rn));
    expect(same({ [Rn]: 0x30000000 }).registers[Rd]).toBe(0x7fffffff);
  });

  test("Q is sticky across a chain of saturating and plain operations", async () => {
    // qadd r2, r1, r0 (saturates); qadd r3, r4, r5 (does not); qsub r6, r4, r5
    const run = await machine(
      [
        armSaturating("qadd", 2, 0, 1),
        armSaturating("qadd", 3, 5, 4),
        armSaturating("qsub", 6, 5, 4),
        ReturnArm,
      ],
      false,
    );
    const outcome = run({ 0: 0x7fffffff, 1: 1, 4: 2, 5: 3 });
    expect([outcome.registers[2], outcome.registers[3], outcome.registers[6], outcome.q]).toEqual([
      0x7fffffff, 5, 0xffffffff, 1,
    ]);
    expect(run({ 0: 1, 1: 1, 4: 2, 5: 3 }).q).toBe(0);
  });

  test("a condition that fails leaves the destination and Q alone", async () => {
    // qaddeq r2, r1, r0 with Z clear
    const run = await arm((armSaturating("qadd", Rd, Rn, Rm) & 0x0fffffff) >>> 0);
    const outcome = run({ [Rn]: 0x7fffffff, [Rm]: 1, [Rd]: 9 });
    expect([outcome.registers[Rd], outcome.q]).toEqual([9, 0]);
  });
});
