import { describe, expect, test } from "vite-plus/test";
import {
  armDual,
  armDualLong,
  armMostSignificant,
  armUmaal,
  thumbDual,
  thumbDualLong,
  thumbMostSignificant,
  thumbUmaal,
  type Dual,
} from "./multiply-encoding";
import {
  dualProducts,
  pairResult,
  pairValue,
  smlad,
  smmla,
  umaal,
  type WordResult,
} from "./multiply-model";
import { packThumb, type Halfwords } from "./saturate-encoding";
import { ReturnArm, ReturnThumb, machine, type Registers } from "./test-machine";

const Rn = 0,
  Rm = 1,
  Rd = 2,
  Ra = 3,
  Lo = 4,
  Hi = 5;
const Ge = 0b1010;
const Forms: readonly Dual[] = [
  { exchange: false, subtract: false },
  { exchange: true, subtract: false },
  { exchange: false, subtract: true },
  { exchange: true, subtract: true },
];
const Operands = [
  0, 1, 0x7fff, 0x8000, 0xffff, 0x80000000, 0x7fff0000, 0x80008000, 0x7fff7fff, 0xffffffff,
  0x12348765, 0xffff7fff, 0x80007fff, 0x00018000, 0x7fffffff, 0x80000001, 0x80008001, 0x7fff8000,
];
/** A dual product sum reaches 2^31 only for 0x8000 in all four halves. */
const Accumulators = [
  0, 1, 0xffffffff, 0x7fffffff, 0x80000000, 0x80000001, 0x3fffffff, 0x40000000, 0xc0000000,
  0x7ffe0000, 0x80010000, 0xbfffffff,
];
const Pairs: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0xffffffff, 0],
  [0xffffffff, 0xffffffff],
  [0, 0x80000000],
  [0xffffffff, 0x7fffffff],
  [0x80000000, 0],
  [0x7fffffff, 0x00000001],
  [0x00018000, 0xfffffffe],
];
const Wide = [0, 1, 2, 0x7fffffff, 0x80000000, 0x80000001, 0xfffffffe, 0xffffffff, 0x12345678];

const arm = (word: number) => machine([word, ReturnArm], false);
const thumb = (halves: Halfwords) => machine([packThumb(halves), ReturnThumb], true);
type Run = Awaited<ReturnType<typeof arm>>;
const bothSets = async (word: number, halves: Halfwords): Promise<readonly Run[]> => [
  await arm(word),
  await thumb(halves),
];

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

describe("SMUAD, SMUSD, SMLAD and SMLSD execution", () => {
  test.each(Forms)("SMU%j matches the model; only SMUAD can set Q", async (form) => {
    for (const run of await bothSets(
      armDual(Rd, Rn, Rm, undefined, form),
      thumbDual(Rd, Rn, Rm, undefined, form),
    ))
      for (const rn of Operands)
        for (const rm of Operands)
          expectWord(
            run,
            { [Rn]: rn, [Rm]: rm },
            smlad(rn, rm, undefined, form.exchange, form.subtract),
          );
  });

  test.each(Forms)("SML%j matches the model and sets Q on overflow", async (form) => {
    for (const run of await bothSets(
      armDual(Rd, Rn, Rm, Ra, form),
      thumbDual(Rd, Rn, Rm, Ra, form),
    ))
      for (const rn of Operands)
        for (const rm of Operands)
          for (const ra of Accumulators)
            expectWord(
              run,
              { [Rn]: rn, [Rm]: rm, [Ra]: ra },
              smlad(rn, rm, ra, form.exchange, form.subtract),
            );
  });

  test("SMUAD overflows only when both products are 0x8000 * 0x8000", async () => {
    const run = await arm(
      armDual(Rd, Rn, Rm, undefined, Forms[0] ?? { exchange: false, subtract: false }),
    );
    const overflow = run({ [Rn]: 0x80008000, [Rm]: 0x80008000 });
    expect([overflow.registers[Rd], overflow.q]).toEqual([0x80000000, 1]);
    const exact = run({ [Rn]: 0x80008000, [Rm]: 0x80007fff });
    expect([exact.registers[Rd], exact.q]).toEqual([0x8000, 0]);
    const exchanged = await thumb(
      thumbDual(Rd, Rn, Rm, undefined, Forms[1] ?? { exchange: true, subtract: false }),
    );
    const swap = exchanged({ [Rn]: 0x00020003, [Rm]: 0x00050007 });
    expect(swap.registers[Rd]).toBe(3 * 5 + 2 * 7);
  });

  test("SMUSD cannot overflow and SMLSD accumulates after the subtraction", async () => {
    const run = await arm(
      armDual(Rd, Rn, Rm, undefined, Forms[2] ?? { exchange: false, subtract: true }),
    );
    const extreme = run({ [Rn]: 0x80007fff, [Rm]: 0x8000_8000 });
    expect(extreme.q).toBe(0);
    expect(extreme.registers[Rd]).toBe(
      Number(BigInt.asUintN(32, dualProducts(0x80007fff, 0x80008000, false, true))),
    );
    const accumulate = await arm(
      armDual(Rd, Rn, Rm, Ra, Forms[2] ?? { exchange: false, subtract: true }),
    );
    const overflow = accumulate({ [Rn]: 0x00000000, [Rm]: 0x7fff8000, [Ra]: 0x7fffffff });
    expect([overflow.registers[Rd], overflow.q]).toEqual([0x7fffffff, 0]);
    const exceeds = accumulate({ [Rn]: 0x7fff8000, [Rm]: 0x7fff8000, [Ra]: 0x7fffffff });
    expect(exceeds.q).toBe(smlad(0x7fff8000, 0x7fff8000, 0x7fffffff, false, true).q);
  });

  test("the destination may alias rn, rm or ra", async () => {
    const form = { exchange: true, subtract: false };
    const intoRa = await arm(armDual(Ra, Rn, Rm, Ra, form));
    expect(intoRa({ [Rn]: 0x00020003, [Rm]: 0x00050007, [Ra]: 100 }).registers[Ra]).toBe(129);
    const intoRm = await thumb(thumbDual(Rm, Rn, Rm, undefined, form));
    expect(intoRm({ [Rn]: 0x00020003, [Rm]: 0x00050007 }).registers[Rm]).toBe(29);
  });

  test("Q is sticky across instructions and a failed condition leaves it alone", async () => {
    const form = { exchange: false, subtract: false };
    // smuad r2, r0, r1 (overflows); smlad r6, r4, r5, r7 (does not)
    const chain = await machine(
      [armDual(2, 0, 1, undefined, form), armDual(6, 4, 5, 7, form), ReturnArm],
      false,
    );
    const outcome = chain({ 0: 0x80008000, 1: 0x80008000, 4: 1, 5: 2, 7: 3 });
    expect([outcome.registers[2], outcome.registers[6], outcome.q]).toEqual([0x80000000, 5, 1]);
    const conditional = await arm(armDual(Rd, Rn, Rm, undefined, form, 0));
    const skipped = conditional({ [Rn]: 0x80008000, [Rm]: 0x80008000, [Rd]: 9 });
    expect([skipped.registers[Rd], skipped.q]).toEqual([9, 0]);
  });
});

describe("SMLALD and SMLSLD execution", () => {
  test.each(Forms)("%j matches the 64-bit model and never touches Q", async (form) => {
    const registers = { lo: Lo, hi: Hi, rn: Rn, rm: Rm };
    for (const run of await bothSets(armDualLong(registers, form), thumbDualLong(registers, form)))
      for (const rn of Operands)
        for (const rm of Operands)
          for (const [lo, hi] of Pairs) {
            const expected = pairResult(
              dualProducts(rn, rm, form.exchange, form.subtract) + pairValue(lo, hi),
            );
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

  test("carries between the words and wraps at 64 bits", async () => {
    const run = await arm(
      armDualLong({ lo: Lo, hi: Hi, rn: Rn, rm: Rm }, { exchange: false, subtract: false }),
    );
    const carry = run({ [Rn]: 0x00020003, [Rm]: 0x00050007, [Lo]: 0xffffffff, [Hi]: 1 });
    expect([carry.registers[Lo], carry.registers[Hi]]).toEqual([30, 2]);
    const wrap = run({ [Rn]: 0x00010001, [Rm]: 0x00010000, [Lo]: 0xffffffff, [Hi]: 0xffffffff });
    expect([wrap.registers[Lo], wrap.registers[Hi]]).toEqual([0, 0]);
  });

  test("a condition that fails leaves the pair alone", async () => {
    const run = await arm(
      armDualLong(
        { lo: Lo, hi: Hi, rn: Rn, rm: Rm },
        Forms[0] ?? { exchange: false, subtract: false },
        0,
      ),
    );
    const outcome = run({ [Rn]: 0x10001, [Rm]: 0x20002, [Lo]: 5, [Hi]: 6 });
    expect([outcome.registers[Lo], outcome.registers[Hi]]).toEqual([5, 6]);
  });
});

describe("UMAAL execution", () => {
  const registers = { lo: Lo, hi: Hi, rn: Rn, rm: Rm };
  test("matches the unsigned model, including the largest possible sum", async () => {
    for (const run of await bothSets(armUmaal(registers), thumbUmaal(registers)))
      for (const rn of Wide)
        for (const rm of Wide)
          for (const lo of Wide)
            for (const hi of Wide) {
              const expected = umaal(rn, rm, lo, hi);
              const outcome = run({ [Rn]: rn, [Rm]: rm, [Lo]: lo, [Hi]: hi }, Ge, 1);
              expect([rn, rm, lo, hi, outcome.registers[Lo], outcome.registers[Hi]]).toEqual([
                rn,
                rm,
                lo,
                hi,
                expected.lo,
                expected.hi,
              ]);
              expect([outcome.q, outcome.ge]).toEqual([1, Ge]);
            }
  });

  test("0xffffffff * 0xffffffff + 0xffffffff + 0xffffffff fills 64 bits", async () => {
    const run = await arm(armUmaal(registers));
    const outcome = run({ [Rn]: 0xffffffff, [Rm]: 0xffffffff, [Lo]: 0xffffffff, [Hi]: 0xffffffff });
    expect([outcome.registers[Lo], outcome.registers[Hi]]).toEqual([0xffffffff, 0xffffffff]);
  });

  test("a condition that fails leaves the pair alone", async () => {
    const run = await arm(armUmaal(registers, 0));
    const outcome = run({ [Rn]: 3, [Rm]: 4, [Lo]: 5, [Hi]: 6 });
    expect([outcome.registers[Lo], outcome.registers[Hi]]).toEqual([5, 6]);
  });
});

describe("SMMUL, SMMLA and SMMLS execution", () => {
  const Cases = [
    { subtract: false, round: false },
    { subtract: false, round: true },
    { subtract: true, round: false },
    { subtract: true, round: true },
  ];
  test.each(Cases)("%j matches the model with and without an accumulator", async (form) => {
    for (const ra of [undefined, ...Wide.slice(0, 7)]) {
      if (ra === undefined && form.subtract) continue;
      for (const run of await bothSets(
        armMostSignificant(Rd, Rn, Rm, ra === undefined ? undefined : Ra, form),
        thumbMostSignificant(Rd, Rn, Rm, ra === undefined ? undefined : Ra, form),
      ))
        for (const rn of Wide)
          for (const rm of Wide) {
            const outcome = run({ [Rn]: rn, [Rm]: rm, [Ra]: ra ?? 0 }, Ge, 0);
            expect([rn, rm, ra, outcome.registers[Rd], outcome.q, outcome.ge]).toEqual([
              rn,
              rm,
              ra,
              smmla(rn, rm, ra, form.subtract, form.round),
              0,
              Ge,
            ]);
          }
    }
  });
});
