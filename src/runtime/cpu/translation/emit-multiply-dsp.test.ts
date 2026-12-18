import { describe, expect, test } from "vite-plus/test";
import {
  armHalfLong,
  armHalfMultiply,
  armWordMultiply,
  thumbHalfLong,
  thumbHalfMultiply,
  thumbWordMultiply,
  type Halves,
} from "./multiply-encoding";
import { halfword, pairResult, pairValue, smlawy, smlaxy, type WordResult } from "./multiply-model";
import { packThumb, type Halfwords } from "./saturate-encoding";
import { ReturnArm, ReturnThumb, machine, type Registers } from "./test-machine";

const Rn = 0,
  Rm = 1,
  Rd = 2,
  Ra = 3,
  Lo = 4,
  Hi = 5;
const Ge = 0b0101;
const Variants: readonly Halves[] = [
  { nTop: false, mTop: false },
  { nTop: true, mTop: false },
  { nTop: false, mTop: true },
  { nTop: true, mTop: true },
];
/** Words whose halfwords sit on every sign and magnitude boundary. */
const Operands = [
  0, 1, 0x7fff, 0x8000, 0xffff, 0x80000000, 0x7fff0000, 0x80008000, 0x7fff7fff, 0xffffffff,
  0x12348765, 0xffff7fff, 0x80007fff, 0x00018000, 0x7fffffff, 0x80000001,
];
/** Accumulators around the overflow thresholds of a halfword product (at most 2^30). */
const Accumulators = [
  0, 1, 0xffffffff, 0x3fffffff, 0x40000000, 0x7fffffff, 0x80000000, 0x80000001, 0xbfffffff,
  0xc0000000, 0xc0000001, 0x7fffc000, 0x80004000,
];
/** 64-bit accumulators as [lo, hi]: carries between the words, and both signed limits. */
const Pairs: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0xffffffff, 0],
  [0xffffffff, 0xffffffff],
  [0, 0x80000000],
  [0xffffffff, 0x7fffffff],
  [0x80000000, 0],
  [0x40000000, 0],
  [0xc0000000, 0xffffffff],
  [0x00018000, 0x00000001],
];

const arm = (word: number) => machine([word, ReturnArm], false);
const thumb = (halves: Halfwords) => machine([packThumb(halves), ReturnThumb], true);
type Run = Awaited<ReturnType<typeof arm>>;

/** Both instruction sets, each given the form's ARM word and Thumb-2 halfwords. */
async function bothSets(word: number, halves: Halfwords): Promise<readonly Run[]> {
  return [await arm(word), await thumb(halves)];
}

/** Checks the destination and Q from Q clear and from Q already set, and that GE and the sources are kept. */
function expectWord(run: Run, inputs: Registers, expected: WordResult) {
  const label = Object.values(inputs).map((value) => value.toString(16));
  const fresh = run(inputs, Ge, 0);
  expect([label, fresh.registers[Rd], fresh.q, fresh.ge]).toEqual([
    label,
    expected.result,
    expected.q,
    Ge,
  ]);
  const sticky = run(inputs, Ge, 1);
  expect([label, sticky.registers[Rd], sticky.q]).toEqual([label, expected.result, 1]);
  expect([fresh.registers[Rn], fresh.registers[Rm]]).toEqual([inputs[Rn], inputs[Rm]]);
}

describe("SMULxy and SMLAxy execution", () => {
  test.each(Variants)("SMULxy %j never sets Q and matches the model", async (halves) => {
    for (const run of await bothSets(
      armHalfMultiply(Rd, Rn, Rm, undefined, halves),
      thumbHalfMultiply(Rd, Rn, Rm, undefined, halves),
    ))
      for (const rn of Operands)
        for (const rm of Operands) {
          const expected = smlaxy(rn, rm, undefined, halves.nTop, halves.mTop);
          expect(expected.q).toBe(0);
          expectWord(run, { [Rn]: rn, [Rm]: rm }, { result: expected.result, q: 0 });
        }
  });

  test.each(Variants)("SMLAxy %j matches the model and sets Q on overflow", async (halves) => {
    for (const run of await bothSets(
      armHalfMultiply(Rd, Rn, Rm, Ra, halves),
      thumbHalfMultiply(Rd, Rn, Rm, Ra, halves),
    ))
      for (const rn of Operands)
        for (const rm of Operands)
          for (const ra of Accumulators)
            expectWord(
              run,
              { [Rn]: rn, [Rm]: rm, [Ra]: ra },
              smlaxy(rn, rm, ra, halves.nTop, halves.mTop),
            );
  });

  test("the instruction that stops Call of Duty Black Ops Zombies: fb12 fc04, SMULBB r12, r2, r4", async () => {
    const run = await thumb([0xfb12, 0xfc04]);
    const outcome = run({ 2: 0xffff8000, 4: 0x12348000 });
    expect(outcome.registers[12]).toBe(0x40000000);
    expect(outcome.q).toBe(0);
    expect(run({ 2: 3, 4: 0xfffffffd }).registers[12]).toBe(0xfffffff7);
  });

  test("known overflow and no-overflow cases", async () => {
    const run = await arm(
      armHalfMultiply(Rd, Rn, Rm, Ra, Variants[0] ?? { nTop: false, mTop: false }),
    );
    const at = (rn: number, rm: number, ra: number) => run({ [Rn]: rn, [Rm]: rm, [Ra]: ra });
    // 0x8000 * 0x8000 = 0x40000000
    expect(at(0x8000, 0x8000, 0x3fffffff)).toMatchObject({ q: 0 });
    expect(at(0x8000, 0x8000, 0x3fffffff).registers[Rd]).toBe(0x7fffffff);
    expect(at(0x8000, 0x8000, 0x40000000)).toMatchObject({ q: 1 });
    expect(at(0x8000, 0x8000, 0x40000000).registers[Rd]).toBe(0x80000000);
    // 0x7fff * -0x8000 + INT32_MIN underflows
    expect(at(0x7fff, 0x8000, 0x80000000)).toMatchObject({ q: 1 });
    expect(at(0x7fff, 0x8000, 0x80000000).registers[Rd]).toBe(0x40008000);
    expect(at(0x7fff, 0x8000, 0xc0000000)).toMatchObject({ q: 0 });
    expect(at(0, 0, 0xffffffff)).toMatchObject({ q: 0 });
  });

  test("a destination that aliases rn, rm or ra works", async () => {
    const halves = { nTop: true, mTop: false };
    const intoRn = await arm(armHalfMultiply(Rn, Rn, Rm, Ra, halves));
    expect(intoRn({ [Rn]: 0x00030000, [Rm]: 5, [Ra]: 7 }).registers[Rn]).toBe(22);
    const intoRa = await thumb(thumbHalfMultiply(Ra, Rn, Rm, Ra, halves));
    expect(intoRa({ [Rn]: 0x00030000, [Rm]: 5, [Ra]: 7 }).registers[Ra]).toBe(22);
    const square = await arm(armHalfMultiply(Rd, Rn, Rn, undefined, { nTop: false, mTop: true }));
    expect(square({ [Rn]: 0x0003ffff }).registers[Rd]).toBe(0xfffffffd);
  });

  test("Q is only ever set: a later instruction that does not overflow keeps it", async () => {
    // smlabb r2, r0, r1, r3 (overflows); smlabb r6, r0, r1, r7 (does not); smulbb r8, r0, r1
    const halves = { nTop: false, mTop: false };
    const run = await machine(
      [
        armHalfMultiply(2, 0, 1, 3, halves),
        armHalfMultiply(6, 0, 1, 7, halves),
        armHalfMultiply(8, 0, 1, undefined, halves),
        ReturnArm,
      ],
      false,
    );
    const first = run({ 0: 0x8000, 1: 0x8000, 3: 0x40000000, 7: 1 });
    expect([first.registers[2], first.registers[6], first.registers[8], first.q]).toEqual([
      0x80000000, 0x40000001, 0x40000000, 1,
    ]);
    expect(run({ 0: 0x8000, 1: 0x8000, 3: 0, 7: 1 }).q).toBe(0);
  });

  test("a condition that fails leaves the destination and Q alone", async () => {
    const halves = { nTop: false, mTop: false };
    const run = await arm(armHalfMultiply(Rd, Rn, Rm, Ra, halves, 0));
    const outcome = run({ [Rn]: 0x8000, [Rm]: 0x8000, [Ra]: 0x40000000, [Rd]: 9 });
    expect([outcome.registers[Rd], outcome.q]).toEqual([9, 0]);
    const kept = run({ [Rn]: 0x8000, [Rm]: 0x8000, [Ra]: 0x40000000, [Rd]: 9 }, 0, 1);
    expect([kept.registers[Rd], kept.q]).toEqual([9, 1]);
  });
});

describe("SMULWy and SMLAWy execution", () => {
  test.each([false, true])("SMULWy top=%s never sets Q and matches the model", async (mTop) => {
    for (const run of await bothSets(
      armWordMultiply(Rd, Rn, Rm, undefined, mTop),
      thumbWordMultiply(Rd, Rn, Rm, undefined, mTop),
    ))
      for (const rn of Operands)
        for (const rm of Operands) {
          const expected = smlawy(rn, rm, undefined, mTop);
          expectWord(run, { [Rn]: rn, [Rm]: rm }, { result: expected.result, q: 0 });
        }
  });

  test.each([false, true])("SMLAWy top=%s matches the model and sets Q", async (mTop) => {
    for (const run of await bothSets(
      armWordMultiply(Rd, Rn, Rm, Ra, mTop),
      thumbWordMultiply(Rd, Rn, Rm, Ra, mTop),
    ))
      for (const rn of Operands)
        for (const rm of Operands)
          for (const ra of Accumulators)
            expectWord(run, { [Rn]: rn, [Rm]: rm, [Ra]: ra }, smlawy(rn, rm, ra, mTop));
  });

  test("keeps the top 32 of the 48-bit product, rounding towards minus infinity", async () => {
    const run = await arm(armWordMultiply(Rd, Rn, Rm, undefined, false));
    expect(run({ [Rn]: 0x7fffffff, [Rm]: 0x7fff }).registers[Rd]).toBe(0x3fff7fff);
    expect(run({ [Rn]: 0x80000000, [Rm]: 0x8000 }).registers[Rd]).toBe(0x40000000);
    expect(run({ [Rn]: 0xffffffff, [Rm]: 1 }).registers[Rd]).toBe(0xffffffff);
    expect(run({ [Rn]: 0xffff0001, [Rm]: 1 }).registers[Rd]).toBe(0xffffffff);
    expect(run({ [Rn]: 0x00010000, [Rm]: 0xffff }).registers[Rd]).toBe(0xffffffff);
    const accumulate = await arm(armWordMultiply(Rd, Rn, Rm, Ra, true));
    const overflow = accumulate({ [Rn]: 0x7fffffff, [Rm]: 0x7fff0000, [Ra]: 0x7fffffff });
    expect([overflow.registers[Rd], overflow.q]).toEqual([0xbfff7ffe, 1]);
    expect(accumulate({ [Rn]: 0x10000, [Rm]: 0x00010000, [Ra]: 5 })).toMatchObject({ q: 0 });
  });

  test("a condition that fails leaves Q alone", async () => {
    const run = await arm(armWordMultiply(Rd, Rn, Rm, Ra, false, 0));
    const outcome = run({ [Rn]: 0x7fffffff, [Rm]: 0x7fff, [Ra]: 0x7fffffff, [Rd]: 9 });
    expect([outcome.registers[Rd], outcome.q]).toEqual([9, 0]);
  });
});

describe("SMLALxy execution", () => {
  test.each(Variants)("%j matches the 64-bit model and never touches Q", async (halves) => {
    for (const run of await bothSets(
      armHalfLong({ lo: Lo, hi: Hi, rn: Rn, rm: Rm }, halves),
      thumbHalfLong({ lo: Lo, hi: Hi, rn: Rn, rm: Rm }, halves),
    ))
      for (const rn of Operands)
        for (const rm of Operands)
          for (const [lo, hi] of Pairs) {
            const value = halfword(rn, halves.nTop) * halfword(rm, halves.mTop) + pairValue(lo, hi);
            const expected = pairResult(value);
            for (const q of [0, 1]) {
              const outcome = run({ [Rn]: rn, [Rm]: rm, [Lo]: lo, [Hi]: hi }, Ge, q);
              expect([rn, rm, lo, hi, outcome.registers[Lo], outcome.registers[Hi]]).toEqual([
                rn,
                rm,
                lo,
                hi,
                expected.lo,
                expected.hi,
              ]);
              expect([outcome.q, outcome.ge]).toEqual([q, Ge]);
            }
          }
  });

  test("carries from the low word and wraps at 64 bits", async () => {
    const run = await arm(
      armHalfLong({ lo: Lo, hi: Hi, rn: Rn, rm: Rm }, { nTop: false, mTop: false }),
    );
    const carry = run({ [Rn]: 2, [Rm]: 3, [Lo]: 0xfffffffe, [Hi]: 7 });
    expect([carry.registers[Lo], carry.registers[Hi]]).toEqual([4, 8]);
    const wrap = run({ [Rn]: 1, [Rm]: 1, [Lo]: 0xffffffff, [Hi]: 0xffffffff });
    expect([wrap.registers[Lo], wrap.registers[Hi]]).toEqual([0, 0]);
    const negative = run({ [Rn]: 0xffff, [Rm]: 1, [Lo]: 0, [Hi]: 0 });
    expect([negative.registers[Lo], negative.registers[Hi]]).toEqual([0xffffffff, 0xffffffff]);
    const limit = run({ [Rn]: 1, [Rm]: 1, [Lo]: 0xffffffff, [Hi]: 0x7fffffff });
    expect([limit.registers[Lo], limit.registers[Hi]]).toEqual([0, 0x80000000]);
  });

  test("a condition that fails leaves the pair alone", async () => {
    const run = await arm(
      armHalfLong({ lo: Lo, hi: Hi, rn: Rn, rm: Rm }, { nTop: true, mTop: true }, 0),
    );
    const outcome = run({ [Rn]: 0x10000, [Rm]: 0x20000, [Lo]: 5, [Hi]: 6 });
    expect([outcome.registers[Lo], outcome.registers[Hi]]).toEqual([5, 6]);
  });
});
