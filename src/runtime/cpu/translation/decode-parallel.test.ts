import { describe, expect, test } from "vite-plus/test";
import { decode } from "./decode-arm";
import type { ParallelForm, ParallelMode } from "./instruction";
import { decodeThumbRange } from "./thumb-range";

interface Prefix {
  readonly name: string;
  readonly signed: boolean;
  readonly mode: ParallelMode;
  readonly arm: number;
  readonly thumb: number;
}
interface Form {
  readonly name: ParallelForm;
  readonly arm: number;
  readonly thumb: number;
}
const Prefixes: readonly Prefix[] = [
  { name: "s", signed: true, mode: "plain", arm: 0b001, thumb: 0b0000 },
  { name: "q", signed: true, mode: "saturate", arm: 0b010, thumb: 0b0001 },
  { name: "sh", signed: true, mode: "halve", arm: 0b011, thumb: 0b0010 },
  { name: "u", signed: false, mode: "plain", arm: 0b101, thumb: 0b0100 },
  { name: "uq", signed: false, mode: "saturate", arm: 0b110, thumb: 0b0101 },
  { name: "uh", signed: false, mode: "halve", arm: 0b111, thumb: 0b0110 },
];
const Forms: readonly Form[] = [
  { name: "add16", arm: 0b000, thumb: 0b001 },
  { name: "asx", arm: 0b001, thumb: 0b010 },
  { name: "sax", arm: 0b010, thumb: 0b110 },
  { name: "sub16", arm: 0b011, thumb: 0b101 },
  { name: "add8", arm: 0b100, thumb: 0b000 },
  { name: "sub8", arm: 0b111, thumb: 0b100 },
];
const all = Prefixes.flatMap((prefix) => Forms.map((form) => ({ prefix, form })));

const armParallel = (op1: number, op2: number, rd: number, rn: number, rm: number) =>
  (0xe6000f10 | (op1 << 20) | (rn << 16) | (rd << 12) | (op2 << 5) | rm) >>> 0;
const thumbParallel = (op1: number, op2: number, rd: number, rn: number, rm: number) =>
  [0xfa80 | (op1 << 4) | rn, 0xf000 | (rd << 8) | (op2 << 4) | rm] as const;
const thumb = (halves: readonly number[]) =>
  decodeThumbRange(0x1000, 0x1000 + 2 * halves.length, (address) => halves[(address - 0x1000) / 2]);

describe("parallel add/subtract decoding", () => {
  test.each(all)("ARM $prefix.name $form.name", ({ prefix, form }) => {
    expect(decode(armParallel(prefix.arm, form.arm, 1, 2, 3), 0)).toEqual({
      cond: 14,
      kind: "parallel",
      form: form.name,
      mode: prefix.mode,
      signed: prefix.signed,
      rd: 1,
      rn: 2,
      rm: 3,
    });
  });

  test.each(all)("Thumb $prefix.name $form.name", ({ prefix, form }) => {
    const [first] = thumb(thumbParallel(8 | form.thumb, prefix.thumb, 1, 2, 3));
    expect(first).toMatchObject({ address: 0x1000, size: 4 });
    expect(first?.instruction).toEqual({
      cond: 14,
      kind: "parallel",
      form: form.name,
      mode: prefix.mode,
      signed: prefix.signed,
      rd: 1,
      rn: 2,
      rm: 3,
    });
  });

  test("decodes the strlen idiom UADD8 r2, r2, r12; SEL r2, r4, r12", () => {
    const [uadd8, sel] = thumb([0xfa82, 0xf24c, 0xfaa4, 0xf28c]);
    expect(uadd8?.instruction).toMatchObject({
      kind: "parallel",
      form: "add8",
      mode: "plain",
      signed: false,
      rd: 2,
      rn: 2,
      rm: 12,
    });
    expect(sel?.instruction).toEqual({ cond: 14, kind: "sel", rd: 2, rn: 4, rm: 12 });
    expect(decode(0xe6522f9c, 0)).toMatchObject({ kind: "parallel", form: "add8", rm: 12 });
    expect(decode(0xe6842fbc, 0)).toEqual({ cond: 14, kind: "sel", rd: 2, rn: 4, rm: 12 });
  });

  test("keeps the condition of ARM forms", () => {
    expect(decode(0x16522f9c, 0)).toMatchObject({ cond: 1, kind: "parallel" });
    expect(decode(0x06842fbc, 0)).toMatchObject({ cond: 0, kind: "sel" });
  });

  test("leaves reserved op2 values and PC operands unsupported", () => {
    const unsupported = { cond: 14, kind: "unsupported" };
    for (const op2 of [0b101, 0b110]) {
      expect(decode(armParallel(0b101, op2, 1, 2, 3), 0)).toEqual(unsupported);
      expect(thumb(thumbParallel(0b1111, 0b0100, 1, 2, 3))[0]?.instruction).toEqual(unsupported);
    }
    expect(decode(armParallel(0b100, 0, 1, 2, 3), 0)).toEqual(unsupported);
    expect(decode(armParallel(0b101, 0b100, 15, 2, 3), 0)).toEqual(unsupported);
    expect(decode(armParallel(0b101, 0b100, 1, 15, 3), 0)).toEqual(unsupported);
    expect(decode(armParallel(0b101, 0b100, 1, 2, 15), 0)).toEqual(unsupported);
    expect(decode(0xe68f2fb3, 0)).toEqual(unsupported);
    for (const [rd, rn, rm] of [
      [15, 2, 3],
      [1, 15, 3],
      [1, 2, 15],
    ] as const) {
      const [pc, sel] = [
        thumb(thumbParallel(0b1000, 0b0100, rd, rn, rm))[0],
        thumb([0xfaa0 | rn, 0xf080 | (rd << 8) | rm])[0],
      ];
      expect(pc?.instruction).toEqual(unsupported);
      expect(sel?.instruction).toEqual(unsupported);
    }
  });

  test("keeps the neighbouring media instructions", () => {
    expect(decode(0xe6af2073, 0)).toMatchObject({ kind: "extend", form: "b" });
    expect(thumb([0xfa90, 0xf080])[0]?.instruction).toMatchObject({ kind: "reverse" });
    expect(thumb([0xfab0, 0xf080])[0]?.instruction).toMatchObject({ kind: "clz" });
  });
});

describe("USAD8 decoding", () => {
  test("decodes the ARM and Thumb forms with and without accumulate", () => {
    expect(decode(0xe781f312, 0)).toEqual({ cond: 14, kind: "usad8", rd: 1, rn: 2, rm: 3 });
    expect(decode(0xe7814312, 0)).toEqual({ cond: 14, kind: "usad8", rd: 1, rn: 2, rm: 3, ra: 4 });
    expect(thumb([0xfb72, 0xf103])[0]?.instruction).toEqual({
      cond: 14,
      kind: "usad8",
      rd: 1,
      rn: 2,
      rm: 3,
    });
    expect(thumb([0xfb72, 0x4103])[0]?.instruction).toEqual({
      cond: 14,
      kind: "usad8",
      rd: 1,
      rn: 2,
      rm: 3,
      ra: 4,
    });
  });
});
