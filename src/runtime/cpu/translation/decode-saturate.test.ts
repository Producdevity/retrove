import { describe, expect, test } from "vite-plus/test";
import { decode } from "./decode-arm";
import {
  armSaturate,
  armSaturate16,
  armSaturating,
  thumbSaturate,
  thumbSaturate16,
  thumbSaturating,
  type SaturatingOpName,
} from "./saturate-encoding";
import { decodeThumbRange } from "./thumb-range";

const thumb = (halves: readonly number[]) =>
  decodeThumbRange(0x1000, 0x1000 + 2 * halves.length, (address) => halves[(address - 0x1000) / 2]);
const decodeThumb = (halves: readonly number[]) => thumb(halves)[0]?.instruction;
const unsupported = { cond: 14, kind: "unsupported" };
const Lsl = (amount: number) => ({ asr: false, amount });
const Asr = (amount: number) => ({ asr: true, amount });
const Operations: readonly { name: SaturatingOpName; op: string }[] = [
  { name: "qadd", op: "add" },
  { name: "qsub", op: "sub" },
  { name: "qdadd", op: "dadd" },
  { name: "qdsub", op: "dsub" },
];

describe("SSAT and USAT decoding", () => {
  test("decodes the instruction that stops Call of Duty Black Ops Zombies: USAT r3, #4, r3", () => {
    expect(decode(0xe6e43013, 0)).toEqual({
      cond: 14,
      kind: "saturate",
      signed: false,
      width: 4,
      rd: 3,
      rn: 3,
      asr: false,
      amount: 0,
    });
  });

  test("ARM SSAT saturates to sat_imm + 1 bits and USAT to sat_imm bits", () => {
    for (const satImm of [0, 1, 7, 30, 31]) {
      expect(decode(armSaturate(true, satImm, 1, 2, Lsl(0)), 0)).toMatchObject({
        kind: "saturate",
        signed: true,
        width: satImm + 1,
        rd: 1,
        rn: 2,
      });
      expect(decode(armSaturate(false, satImm, 1, 2, Lsl(0)), 0)).toMatchObject({
        kind: "saturate",
        signed: false,
        width: satImm,
      });
    }
  });

  test("ARM LSL and ASR amounts, with ASR #0 meaning ASR #32", () => {
    expect(decode(armSaturate(true, 7, 1, 2, Lsl(31)), 0)).toMatchObject({
      asr: false,
      amount: 31,
    });
    expect(decode(armSaturate(true, 7, 1, 2, Asr(1)), 0)).toMatchObject({ asr: true, amount: 1 });
    expect(decode(armSaturate(false, 7, 1, 2, Asr(31)), 0)).toMatchObject({
      asr: true,
      amount: 31,
    });
    expect(decode(armSaturate(false, 7, 1, 2, Asr(0)), 0)).toMatchObject({ asr: true, amount: 32 });
  });

  test("keeps the ARM condition", () => {
    expect(decode(armSaturate(true, 7, 1, 2, Lsl(0), 1), 0)).toMatchObject({ cond: 1 });
  });

  test("Thumb-2 SSAT and USAT, including the widest and narrowest widths", () => {
    for (const satImm of [0, 1, 15, 30, 31]) {
      expect(decodeThumb(thumbSaturate(true, satImm, 1, 2, Lsl(3)))).toEqual({
        cond: 14,
        kind: "saturate",
        signed: true,
        width: satImm + 1,
        rd: 1,
        rn: 2,
        asr: false,
        amount: 3,
      });
      expect(decodeThumb(thumbSaturate(false, satImm, 1, 2, Asr(31)))).toEqual({
        cond: 14,
        kind: "saturate",
        signed: false,
        width: satImm,
        rd: 1,
        rn: 2,
        asr: true,
        amount: 31,
      });
    }
  });

  test("Thumb-2 shift amounts span imm3 and imm2", () => {
    for (const amount of [0, 1, 3, 4, 17, 31])
      expect(decodeThumb(thumbSaturate(true, 7, 1, 2, Lsl(amount)))).toMatchObject({ amount });
    for (const amount of [1, 2, 4, 9, 31])
      expect(decodeThumb(thumbSaturate(false, 7, 1, 2, Asr(amount)))).toMatchObject({
        asr: true,
        amount,
      });
  });

  test("PC operands and the reserved bit are unsupported", () => {
    expect(decode(armSaturate(true, 7, 15, 2, Lsl(0)), 0)).toEqual(unsupported);
    expect(decode(armSaturate(false, 7, 1, 15, Lsl(0)), 0)).toEqual(unsupported);
    expect(decodeThumb(thumbSaturate(true, 7, 15, 2, Lsl(0)))).toEqual(unsupported);
    expect(decodeThumb(thumbSaturate(false, 7, 1, 15, Lsl(2)))).toEqual(unsupported);
    const [h1, h2] = thumbSaturate(true, 7, 1, 2, Lsl(2));
    expect(decodeThumb([h1, h2 | 0x20])).toEqual(unsupported);
  });

  test("keeps the neighbouring plain-immediate and media instructions", () => {
    expect(decodeThumb([0xf3c0, 0x0100])).toMatchObject({ kind: "extract", signed: false });
    expect(decodeThumb([0xf340, 0x0100])).toMatchObject({ kind: "extract", signed: true });
    expect(decode(0xe7e00052, 0)).toMatchObject({ kind: "extract", signed: false });
    expect(decode(0xe6af2073, 0)).toMatchObject({ kind: "extend", form: "b" });
    expect(decode(0xe6bf1f33, 0)).toMatchObject({ kind: "reverse" });
  });
});

describe("words produced by an assembler", () => {
  test("ARM", () => {
    expect(decode(0xe6a71052, 0)).toMatchObject({ signed: true, width: 8, asr: true, amount: 32 });
    expect(decode(0xe6a71292, 0)).toMatchObject({ signed: true, width: 8, asr: false, amount: 5 });
    expect(decode(0xe6a71f32, 0)).toMatchObject({ kind: "saturate16", signed: true, width: 8 });
    expect(decode(0xe6e81f32, 0)).toMatchObject({ kind: "saturate16", signed: false, width: 8 });
    expect(decode(0xe1031052, 0)).toMatchObject({ kind: "qarith", op: "add", rd: 1, rn: 3, rm: 2 });
    expect(decode(0xe1431052, 0)).toMatchObject({ op: "dadd" });
    expect(decode(0xe1231052, 0)).toMatchObject({ op: "sub" });
    expect(decode(0xe1631052, 0)).toMatchObject({ op: "dsub" });
  });

  test("Thumb-2", () => {
    expect(decodeThumb([0xf302, 0x01c7])).toMatchObject({ signed: true, width: 8, amount: 3 });
    expect(decodeThumb([0xf3a2, 0x1148])).toMatchObject({ signed: false, asr: true, amount: 5 });
    expect(decodeThumb([0xf322, 0x0107])).toMatchObject({ kind: "saturate16", signed: true });
    expect(decodeThumb([0xf3a2, 0x0108])).toMatchObject({ kind: "saturate16", signed: false });
    expect(decodeThumb([0xfa83, 0xf182])).toMatchObject({ op: "add", rd: 1, rn: 3, rm: 2 });
    expect(decodeThumb([0xfa83, 0xf192])).toMatchObject({ op: "dadd" });
    expect(decodeThumb([0xfa83, 0xf1a2])).toMatchObject({ op: "sub" });
    expect(decodeThumb([0xfa83, 0xf1b2])).toMatchObject({ op: "dsub" });
  });
});

describe("SSAT16 and USAT16 decoding", () => {
  test("ARM widths 1..16 for SSAT16 and 0..15 for USAT16", () => {
    for (const satImm of [0, 1, 7, 15]) {
      expect(decode(armSaturate16(true, satImm, 1, 2), 0)).toEqual({
        cond: 14,
        kind: "saturate16",
        signed: true,
        width: satImm + 1,
        rd: 1,
        rn: 2,
      });
      expect(decode(armSaturate16(false, satImm, 1, 2), 0)).toEqual({
        cond: 14,
        kind: "saturate16",
        signed: false,
        width: satImm,
        rd: 1,
        rn: 2,
      });
    }
  });

  test("Thumb-2 forms are the ASR #0 encodings of SSAT and USAT", () => {
    for (const satImm of [0, 1, 7, 15]) {
      expect(decodeThumb(thumbSaturate16(true, satImm, 1, 2))).toEqual({
        cond: 14,
        kind: "saturate16",
        signed: true,
        width: satImm + 1,
        rd: 1,
        rn: 2,
      });
      expect(decodeThumb(thumbSaturate16(false, satImm, 1, 2))).toMatchObject({
        kind: "saturate16",
        signed: false,
        width: satImm,
      });
    }
  });

  test("PC operands and the should-be-zero bit are unsupported", () => {
    expect(decode(armSaturate16(true, 7, 15, 2), 0)).toEqual(unsupported);
    expect(decode(armSaturate16(false, 7, 1, 15), 0)).toEqual(unsupported);
    expect(decodeThumb(thumbSaturate16(true, 7, 15, 2))).toEqual(unsupported);
    expect(decodeThumb(thumbSaturate16(false, 7, 1, 15))).toEqual(unsupported);
    const [h1, h2] = thumbSaturate16(true, 7, 1, 2);
    expect(decodeThumb([h1, h2 | 0x10])).toEqual(unsupported);
  });
});

describe("QADD, QSUB, QDADD and QDSUB decoding", () => {
  test.each(Operations)("ARM and Thumb $name", ({ name, op }) => {
    const expected = { cond: 14, kind: "qarith", op, rd: 1, rn: 2, rm: 3 };
    expect(decode(armSaturating(name, 1, 2, 3), 0)).toEqual(expected);
    expect(decodeThumb(thumbSaturating(name, 1, 2, 3))).toEqual(expected);
  });

  test("keeps the ARM condition", () => {
    expect(decode(0x01021053, 0)).toEqual({
      cond: 0,
      kind: "qarith",
      op: "add",
      rd: 1,
      rn: 2,
      rm: 3,
    });
  });

  test("PC operands are unsupported", () => {
    for (const { name } of Operations)
      for (const [rd, rn, rm] of [
        [15, 2, 3],
        [1, 15, 3],
        [1, 2, 15],
      ] as const) {
        expect(decode(armSaturating(name, rd, rn, rm), 0)).toEqual(unsupported);
        expect(decodeThumb(thumbSaturating(name, rd, rn, rm))).toEqual(unsupported);
      }
  });

  test("keeps CLZ, BX and the Thumb miscellaneous operations", () => {
    expect(decode(0xe16f1f12, 0)).toMatchObject({ kind: "clz" });
    expect(decode(0xe12fff1e, 0)).toMatchObject({ kind: "bx" });
    expect(decodeThumb([0xfab0, 0xf080])).toMatchObject({ kind: "clz" });
    expect(decodeThumb([0xfa90, 0xf080])).toMatchObject({ kind: "reverse" });
  });
});
