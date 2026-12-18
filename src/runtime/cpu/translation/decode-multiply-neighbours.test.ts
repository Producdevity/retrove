import { describe, expect, test } from "vite-plus/test";
import { decode } from "./decode-arm";
import { armMostSignificant, thumbMostSignificant } from "./multiply-encoding";
import { decodeThumbRange } from "./thumb-range";

const thumb = (halves: readonly number[]) =>
  decodeThumbRange(0x1000, 0x1000 + 2 * halves.length, (address) => halves[(address - 0x1000) / 2]);
const decodeThumb = (halves: readonly number[]) => thumb(halves)[0]?.instruction;

describe("neighbouring encodings are unchanged", () => {
  test("ARM", () => {
    expect(decode(0xe0010392, 0)).toMatchObject({ kind: "mul", accumulate: "none" });
    expect(decode(0xe0214392, 0)).toMatchObject({ kind: "mul", accumulate: "add" });
    expect(decode(0xe0614392, 0)).toMatchObject({ kind: "mul", accumulate: "sub" });
    expect(decode(0xe0821493, 0)).toMatchObject({ kind: "mull", signed: false, accumulate: false });
    expect(decode(0xe0a21493, 0)).toMatchObject({ kind: "mull", signed: false, accumulate: true });
    expect(decode(0xe0c21493, 0)).toMatchObject({ kind: "mull", signed: true, accumulate: false });
    expect(decode(0xe0e21493, 0)).toMatchObject({ kind: "mull", signed: true, accumulate: true });
    expect(decode(0xe751f312, 0)).toMatchObject({ kind: "mulhigh", subtract: false });
    expect(decode(0xe75143d2, 0)).toMatchObject({ kind: "mulhigh", subtract: true });
    expect(decode(0xe710f312, 0)).toMatchObject({ kind: "div", signed: true });
    expect(decode(0xe730f312, 0)).toMatchObject({ kind: "div", signed: false });
    expect(decode(0xe781f312, 0)).toMatchObject({ kind: "usad8" });
    expect(decode(0xe1021053, 0)).toMatchObject({ kind: "qarith" });
    expect(decode(0xe1d010b2, 0)).toMatchObject({ kind: "mem", size: 2 });
    expect(decode(0xe16f1f12, 0)).toMatchObject({ kind: "clz" });
  });

  test("Thumb-2", () => {
    expect(decodeThumb([0xfb02, 0xf103])).toMatchObject({ kind: "mul", accumulate: "none" });
    expect(decodeThumb([0xfb02, 0x4103])).toMatchObject({ kind: "mul", accumulate: "add" });
    expect(decodeThumb([0xfb02, 0x4113])).toMatchObject({ kind: "mul", accumulate: "sub" });
    expect(decodeThumb([0xfb82, 0x1403])).toMatchObject({ kind: "mull", signed: true });
    expect(decodeThumb([0xfba2, 0x1403])).toMatchObject({ kind: "mull", signed: false });
    expect(decodeThumb([0xfbc2, 0x1403])).toMatchObject({ kind: "mull", accumulate: true });
    expect(decodeThumb([0xfbe2, 0x1403])).toMatchObject({ kind: "mull", signed: false });
    expect(decodeThumb([0xfb92, 0xf1f3])).toMatchObject({ kind: "div", signed: true });
    expect(decodeThumb([0xfbb2, 0xf1f3])).toMatchObject({ kind: "div", signed: false });
    expect(decodeThumb([0xfb52, 0xf103])).toMatchObject({ kind: "mulhigh", subtract: false });
    expect(decodeThumb([0xfb62, 0x4113])).toMatchObject({ kind: "mulhigh", round: true });
    expect(decodeThumb([0xfb72, 0xf103])).toMatchObject({ kind: "usad8" });
    expect(decodeThumb([0xfb72, 0x4103])).toMatchObject({ kind: "usad8", ra: 4 });
  });

  test("multiply-most-significant encoders still decode", () => {
    const smmla = { subtract: false, round: false },
      smmls = { subtract: true, round: true };
    expect(decode(armMostSignificant(1, 2, 3, undefined, smmla), 0)).toMatchObject({
      kind: "mulhigh",
      rd: 1,
      rn: 2,
      rm: 3,
    });
    expect(decode(armMostSignificant(1, 2, 3, 4, smmls), 0)).toMatchObject({
      subtract: true,
      round: true,
      ra: 4,
    });
    expect(decodeThumb(thumbMostSignificant(1, 2, 3, 4, smmls))).toMatchObject({
      kind: "mulhigh",
      subtract: true,
      round: true,
      ra: 4,
    });
  });
});
