import { describe, expect, test } from "vite-plus/test";
import { decode } from "./decode-arm";
import {
  armDual,
  armDualLong,
  armHalfLong,
  armHalfMultiply,
  armUmaal,
  armWordMultiply,
  thumbDual,
  thumbDualLong,
  thumbHalfLong,
  thumbHalfMultiply,
  thumbUmaal,
  thumbWordMultiply,
  type Dual,
  type Halves,
} from "./multiply-encoding";
import { decodeThumbRange } from "./thumb-range";

const thumb = (halves: readonly number[]) =>
  decodeThumbRange(0x1000, 0x1000 + 2 * halves.length, (address) => halves[(address - 0x1000) / 2]);
const decodeThumb = (halves: readonly number[]) => thumb(halves)[0]?.instruction;
const unsupported = { cond: 14, kind: "unsupported" };
const AllHalves: readonly Halves[] = [
  { nTop: false, mTop: false },
  { nTop: true, mTop: false },
  { nTop: false, mTop: true },
  { nTop: true, mTop: true },
];
const AllDual: readonly Dual[] = [
  { exchange: false, subtract: false },
  { exchange: true, subtract: false },
  { exchange: false, subtract: true },
  { exchange: true, subtract: true },
];
const TopTop = { nTop: true, mTop: true };
const BottomBottom = { nTop: false, mTop: false };
const Pair = { lo: 1, hi: 2, rn: 3, rm: 4 };
const Plain = { rd: 1, rn: 2, rm: 3 };

describe("words produced by an assembler (xcrun clang, armv7)", () => {
  test("ARM halfword multiplies", () => {
    const smul = { kind: "mulhalf", ...Plain };
    expect(decode(0xe1610382, 0)).toEqual({ cond: 14, ...smul, nTop: false, mTop: false });
    expect(decode(0xe16103a2, 0)).toEqual({ cond: 14, ...smul, nTop: true, mTop: false });
    expect(decode(0xe16103c2, 0)).toEqual({ cond: 14, ...smul, nTop: false, mTop: true });
    expect(decode(0xe16103e2, 0)).toEqual({ cond: 14, ...smul, nTop: true, mTop: true });
    const smla = { ...smul, ra: 4 };
    expect(decode(0xe1014382, 0)).toEqual({ cond: 14, ...smla, nTop: false, mTop: false });
    expect(decode(0xe10143e2, 0)).toEqual({ cond: 14, ...smla, nTop: true, mTop: true });
    expect(decode(0xe10143c2, 0)).toEqual({ cond: 14, ...smla, nTop: false, mTop: true });
    expect(decode(0xe10143a2, 0)).toEqual({ cond: 14, ...smla, nTop: true, mTop: false });
    expect(decode(0x01610382, 0)).toMatchObject({ cond: 0, kind: "mulhalf" });
  });

  test("ARM word-by-halfword multiplies", () => {
    const smulw = { cond: 14, kind: "mulword", ...Plain };
    expect(decode(0xe12103a2, 0)).toEqual({ ...smulw, mTop: false });
    expect(decode(0xe12103e2, 0)).toEqual({ ...smulw, mTop: true });
    expect(decode(0xe1214382, 0)).toEqual({ ...smulw, ra: 4, mTop: false });
    expect(decode(0xe12143c2, 0)).toEqual({ ...smulw, ra: 4, mTop: true });
  });

  test("ARM SMLALxy", () => {
    const smlal = { cond: 14, kind: "mulhalflong", ...Pair };
    expect(decode(0xe1421483, 0)).toEqual({ ...smlal, nTop: false, mTop: false });
    expect(decode(0xe14214a3, 0)).toEqual({ ...smlal, nTop: true, mTop: false });
    expect(decode(0xe14214c3, 0)).toEqual({ ...smlal, nTop: false, mTop: true });
    expect(decode(0xe14214e3, 0)).toEqual({ ...smlal, nTop: true, mTop: true });
    expect(decode(0x11421483, 0)).toMatchObject({ cond: 1, kind: "mulhalflong" });
  });

  test("ARM dual multiplies", () => {
    const dual = { cond: 14, kind: "muldual", ...Plain };
    expect(decode(0xe701f312, 0)).toEqual({ ...dual, exchange: false, subtract: false });
    expect(decode(0xe701f332, 0)).toEqual({ ...dual, exchange: true, subtract: false });
    expect(decode(0xe701f352, 0)).toEqual({ ...dual, exchange: false, subtract: true });
    expect(decode(0xe701f372, 0)).toEqual({ ...dual, exchange: true, subtract: true });
    expect(decode(0xe7014312, 0)).toEqual({ ...dual, ra: 4, exchange: false, subtract: false });
    expect(decode(0xe7014332, 0)).toEqual({ ...dual, ra: 4, exchange: true, subtract: false });
    expect(decode(0xe7014352, 0)).toEqual({ ...dual, ra: 4, exchange: false, subtract: true });
    expect(decode(0xe7014372, 0)).toEqual({ ...dual, ra: 4, exchange: true, subtract: true });
    expect(decode(0x07058716, 0)).toEqual({
      cond: 0,
      kind: "muldual",
      rd: 5,
      rn: 6,
      rm: 7,
      ra: 8,
      exchange: false,
      subtract: false,
    });
  });

  test("ARM long dual multiplies and UMAAL", () => {
    const long = { cond: 14, kind: "mulduallong", ...Pair };
    expect(decode(0xe7421413, 0)).toEqual({ ...long, exchange: false, subtract: false });
    expect(decode(0xe7421433, 0)).toEqual({ ...long, exchange: true, subtract: false });
    expect(decode(0xe7421453, 0)).toEqual({ ...long, exchange: false, subtract: true });
    expect(decode(0xe7421473, 0)).toEqual({ ...long, exchange: true, subtract: true });
    expect(decode(0xe0421493, 0)).toEqual({ cond: 14, kind: "umaal", ...Pair });
  });

  test("Thumb-2, including the Black Ops Zombies instruction fb12 fc04", () => {
    expect(decodeThumb([0xfb12, 0xfc04])).toEqual({
      cond: 14,
      kind: "mulhalf",
      rd: 12,
      rn: 2,
      rm: 4,
      nTop: false,
      mTop: false,
    });
    const smul = { cond: 14, kind: "mulhalf", ...Plain };
    expect(decodeThumb([0xfb12, 0xf123])).toEqual({ ...smul, nTop: true, mTop: false });
    expect(decodeThumb([0xfb12, 0xf113])).toEqual({ ...smul, nTop: false, mTop: true });
    expect(decodeThumb([0xfb12, 0x4133])).toEqual({ ...smul, ra: 4, nTop: true, mTop: true });
    const smulw = { cond: 14, kind: "mulword", ...Plain };
    expect(decodeThumb([0xfb32, 0xf103])).toEqual({ ...smulw, mTop: false });
    expect(decodeThumb([0xfb32, 0x4113])).toEqual({ ...smulw, ra: 4, mTop: true });
    const smlal = { cond: 14, kind: "mulhalflong", ...Pair };
    expect(decodeThumb([0xfbc3, 0x1284])).toEqual({ ...smlal, nTop: false, mTop: false });
    expect(decodeThumb([0xfbc3, 0x12a4])).toEqual({ ...smlal, nTop: true, mTop: false });
    expect(decodeThumb([0xfbc3, 0x1294])).toEqual({ ...smlal, nTop: false, mTop: true });
    expect(decodeThumb([0xfbc3, 0x12b4])).toEqual({ ...smlal, nTop: true, mTop: true });
    const dual = { cond: 14, kind: "muldual", ...Plain };
    expect(decodeThumb([0xfb22, 0xf103])).toEqual({ ...dual, exchange: false, subtract: false });
    expect(decodeThumb([0xfb22, 0xf113])).toEqual({ ...dual, exchange: true, subtract: false });
    expect(decodeThumb([0xfb42, 0xf103])).toEqual({ ...dual, exchange: false, subtract: true });
    expect(decodeThumb([0xfb42, 0x4113])).toEqual({
      ...dual,
      ra: 4,
      exchange: true,
      subtract: true,
    });
    const long = { cond: 14, kind: "mulduallong", ...Pair };
    expect(decodeThumb([0xfbc3, 0x12c4])).toEqual({ ...long, exchange: false, subtract: false });
    expect(decodeThumb([0xfbc3, 0x12d4])).toEqual({ ...long, exchange: true, subtract: false });
    expect(decodeThumb([0xfbd3, 0x12c4])).toEqual({ ...long, exchange: false, subtract: true });
    expect(decodeThumb([0xfbd3, 0x12d4])).toEqual({ ...long, exchange: true, subtract: true });
    expect(decodeThumb([0xfbe3, 0x1264])).toEqual({ cond: 14, kind: "umaal", ...Pair });
  });
});

describe("encoders round-trip through both decoders", () => {
  test.each(AllHalves)("halfword multiplies %j", (halves) => {
    const { nTop, mTop } = halves;
    for (const ra of [undefined, 4]) {
      const expected = { cond: 14, kind: "mulhalf", ...Plain, nTop, mTop, ...(ra ? { ra } : {}) };
      expect(decode(armHalfMultiply(1, 2, 3, ra, halves), 0)).toEqual(expected);
      expect(decodeThumb(thumbHalfMultiply(1, 2, 3, ra, halves))).toEqual(expected);
    }
    expect(decode(armHalfLong(Pair, halves), 0)).toEqual({
      cond: 14,
      kind: "mulhalflong",
      ...Pair,
      nTop,
      mTop,
    });
    expect(decodeThumb(thumbHalfLong(Pair, halves))).toMatchObject({ kind: "mulhalflong", nTop });
  });

  test.each([false, true])("word-by-halfword multiplies, top %s", (mTop) => {
    for (const ra of [undefined, 4]) {
      const expected = { cond: 14, kind: "mulword", ...Plain, mTop, ...(ra ? { ra } : {}) };
      expect(decode(armWordMultiply(1, 2, 3, ra, mTop), 0)).toEqual(expected);
      expect(decodeThumb(thumbWordMultiply(1, 2, 3, ra, mTop))).toEqual(expected);
    }
  });

  test.each(AllDual)("dual multiplies %j", (form) => {
    for (const ra of [undefined, 4]) {
      const expected = { cond: 14, kind: "muldual", ...Plain, ...form, ...(ra ? { ra } : {}) };
      expect(decode(armDual(1, 2, 3, ra, form), 0)).toEqual(expected);
      expect(decodeThumb(thumbDual(1, 2, 3, ra, form))).toEqual(expected);
    }
    const long = { cond: 14, kind: "mulduallong", ...Pair, ...form };
    expect(decode(armDualLong(Pair, form), 0)).toEqual(long);
    expect(decodeThumb(thumbDualLong(Pair, form))).toEqual(long);
  });

  test("UMAAL and every register number", () => {
    expect(decode(armUmaal(Pair), 0)).toEqual({ cond: 14, kind: "umaal", ...Pair });
    expect(decodeThumb(thumbUmaal(Pair))).toEqual({ cond: 14, kind: "umaal", ...Pair });
    for (let r = 0; r < 15; r++) {
      expect(decode(armHalfMultiply(r, 14 - r, r, r, TopTop), 0)).toMatchObject({
        rd: r,
        rn: 14 - r,
        rm: r,
        ra: r,
      });
    }
  });
});

describe("unsupported forms", () => {
  test("PC operands", () => {
    const halves = { nTop: false, mTop: false },
      form = { exchange: false, subtract: false };
    for (const word of [
      armHalfMultiply(15, 2, 3, undefined, halves),
      armHalfMultiply(1, 15, 3, undefined, halves),
      armHalfMultiply(1, 2, 15, undefined, halves),
      armHalfMultiply(1, 2, 3, 15, halves),
      armWordMultiply(15, 2, 3, undefined, false),
      armWordMultiply(1, 2, 3, 15, false),
      armDual(15, 2, 3, 4, form),
      armDual(1, 15, 3, 4, form),
      armDual(1, 2, 15, 4, form),
      armHalfLong({ ...Pair, lo: 15 }, halves),
      armHalfLong({ ...Pair, hi: 15 }, halves),
      armDualLong({ ...Pair, rn: 15 }, form),
      armDualLong({ ...Pair, rm: 15 }, form),
      armUmaal({ ...Pair, lo: 15 }),
      armUmaal({ ...Pair, rn: 15 }),
    ])
      expect(decode(word, 0)).toEqual(unsupported);
    for (const pair of [
      thumbHalfMultiply(15, 2, 3, undefined, halves),
      thumbHalfMultiply(1, 15, 3, 4, halves),
      thumbHalfMultiply(1, 2, 15, 4, halves),
      thumbWordMultiply(15, 2, 3, undefined, false),
      thumbWordMultiply(1, 2, 15, 4, false),
      thumbDual(15, 2, 3, 4, form),
      thumbDual(1, 15, 3, undefined, form),
      thumbDual(1, 2, 15, undefined, form),
      thumbHalfLong({ ...Pair, hi: 15 }, halves),
      thumbHalfLong({ ...Pair, rm: 15 }, halves),
      thumbDualLong({ ...Pair, lo: 15 }, form),
      thumbDualLong({ ...Pair, rn: 15 }, form),
      thumbUmaal({ ...Pair, hi: 15 }),
      thumbUmaal({ ...Pair, rm: 15 }),
    ])
      expect(decodeThumb(pair)).toEqual(unsupported);
  });

  test("a long multiply with RdLo equal to RdHi", () => {
    const same = { ...Pair, hi: Pair.lo };
    const halves = { nTop: true, mTop: false },
      form = { exchange: true, subtract: false };
    expect(decode(armHalfLong(same, halves), 0)).toEqual(unsupported);
    expect(decode(armDualLong(same, form), 0)).toEqual(unsupported);
    expect(decode(armUmaal(same), 0)).toEqual(unsupported);
    expect(decodeThumb(thumbHalfLong(same, halves))).toEqual(unsupported);
    expect(decodeThumb(thumbDualLong(same, form))).toEqual(unsupported);
    expect(decodeThumb(thumbUmaal(same))).toEqual(unsupported);
  });

  test("reserved bits: ARM SMULxy and SMULWy Ra field, Thumb should-be-zero bits", () => {
    expect(decode((armHalfMultiply(1, 2, 3, undefined, BottomBottom) | 0x1000) >>> 0, 0)).toEqual(
      unsupported,
    );
    expect(decode((armWordMultiply(1, 2, 3, undefined, false) | 0x1000) >>> 0, 0)).toEqual(
      unsupported,
    );
    const [halfOne, halfTwo] = thumbHalfMultiply(1, 2, 3, 4, { nTop: false, mTop: false });
    expect(decodeThumb([halfOne, halfTwo | 0x40])).toEqual(unsupported);
    expect(decodeThumb([halfOne, halfTwo | 0x80])).toEqual(unsupported);
    const [dualOne, dualTwo] = thumbDual(1, 2, 3, 4, { exchange: false, subtract: false });
    expect(decodeThumb([dualOne, dualTwo | 0x20])).toEqual(unsupported);
    const [wordOne, wordTwo] = thumbWordMultiply(1, 2, 3, 4, false);
    expect(decodeThumb([wordOne, wordTwo | 0x40])).toEqual(unsupported);
  });

  test("unallocated long forms", () => {
    expect(decodeThumb([0xfbc3, 0x1264])).toEqual(unsupported);
    expect(decodeThumb([0xfbd3, 0x1284])).toEqual(unsupported);
    expect(decodeThumb([0xfbe3, 0x12c4])).toEqual(unsupported);
    expect(decodeThumb([0xfbc3, 0x12e4])).toEqual(unsupported);
    expect(decode(0xe7014392, 0)).toEqual(unsupported);
    expect(decode(0xe7424493, 0)).toEqual(unsupported);
  });
});
