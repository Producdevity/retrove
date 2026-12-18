import { describe, expect, test } from "vite-plus/test";
import type { ParallelForm, ParallelMode } from "./instruction";
import { ReturnArm, ReturnThumb, machine } from "./test-machine";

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
const cases = Prefixes.flatMap((prefix) => Forms.map((form) => ({ prefix, form })));
const Operands = [
  0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xffff, 0x01ff80fe, 0x80017fff, 0x7fffffff, 0x80000000,
  0x12345678, 0xfedcba98, 0xffffffff,
];
const Rd = 2,
  Rn = 0,
  Rm = 1;

/** `<op> r2, r0, r1` as one ARM word, or as the two Thumb halfwords packed into one word. */
const armWord = (prefix: Prefix, form: Form, [rd, rn, rm] = [Rd, Rn, Rm]) =>
  (0xe6000f10 | (prefix.arm << 20) | (rn << 16) | (rd << 12) | (form.arm << 5) | rm) >>> 0;
const thumbWord = (prefix: Prefix, form: Form, [rd, rn, rm] = [Rd, Rn, Rm]) =>
  (0xfa80 | (form.thumb << 4) | rn | ((0xf000 | (rd << 8) | (prefix.thumb << 4) | rm) << 16)) >>> 0;
const find = (prefix: string, form: ParallelForm) => {
  const found = Prefixes.find((p) => p.name === prefix),
    shape = Forms.find((f) => f.name === form);
  if (!found || !shape) throw new Error("Unknown form");
  return { prefix: found, form: shape };
};

const lanes = (value: number, width: number) =>
  Array.from({ length: 32 / width }, (_, k) => (value >>> (k * width)) & (2 ** width - 1));
const adds = (form: ParallelForm, k: number) =>
  form === "add8" || form === "add16" || (form === "asx" && k === 1) || (form === "sax" && k === 0);

/** The ARM ARM pseudocode per lane on unbounded integers; `ge` is undefined for forms that leave GE alone. */
function reference(form: ParallelForm, prefix: Prefix, rn: number, rm: number) {
  const width = form.endsWith("8") ? 8 : 16,
    span = 2 ** width;
  const value = (lane: number) => (prefix.signed && lane >= span / 2 ? lane - span : lane);
  const n = lanes(rn, width).map(value),
    m = lanes(rm, width).map(value);
  const exchanged = form === "asx" || form === "sax";
  let result = 0,
    ge = 0;
  n.forEach((lane, k) => {
    const other = (exchanged ? m[1 - k] : m[k]) ?? 0;
    const raw = adds(form, k) ? lane + other : lane - other;
    let out = raw;
    if (prefix.mode === "saturate")
      out = Math.min(
        Math.max(raw, prefix.signed ? -span / 2 : 0),
        prefix.signed ? span / 2 - 1 : span - 1,
      );
    if (prefix.mode === "halve") out = Math.floor(raw / 2);
    result += (((out % span) + span) % span) * 2 ** (k * width);
    const passed = !prefix.signed && adds(form, k) ? raw >= span : raw >= 0;
    if (passed) ge |= width === 8 ? 1 << k : 0b11 << (2 * k);
  });
  return { result: result >>> 0, ge: prefix.mode === "plain" ? ge : undefined };
}

describe("parallel add/subtract execution", () => {
  describe.each([
    ["ARM", false],
    ["Thumb", true],
  ] as const)("%s", (_, thumb) => {
    test.each(cases)("$prefix.name $form.name matches the reference", async ({ prefix, form }) => {
      const words = thumb
        ? [thumbWord(prefix, form), ReturnThumb]
        : [armWord(prefix, form), ReturnArm];
      const run = await machine(words, thumb);
      const initial = 0b1010;
      for (const rn of Operands)
        for (const rm of Operands) {
          const expected = reference(form.name, prefix, rn, rm);
          const outcome = run({ [Rn]: rn, [Rm]: rm }, initial);
          expect(outcome.registers[Rd]).toBe(expected.result);
          expect(outcome.ge).toBe(expected.ge ?? initial);
          expect([outcome.registers[Rn], outcome.registers[Rm]]).toEqual([rn, rm]);
        }
    });
  });

  test("a destination that aliases an operand still sees both source values", async () => {
    const { prefix, form } = find("u", "add8");
    const run = await machine([armWord(prefix, form, [0, 0, 1]), ReturnArm], false);
    expect(run({ 0: 0xff01ff01, 1: 0x01010101 }).registers[0]).toBe(0x00020002);
  });

  test.each([
    ["u", "add8", 0xff01ff01, 0x01010101, 0x00020002, 0b1010],
    ["s", "add8", 0x7f7f8080, 0x01010101, 0x80808181, 0b1100],
    ["s", "sub8", 0x00010001, 0x01000100, 0xff01ff01, 0b0101],
    ["u", "sub8", 0x01020304, 0x01030303, 0x00ff0001, 0b1011],
    ["u", "add16", 0xffff0001, 0x00010001, 0x00000002, 0b1100],
    ["u", "asx", 0x00020005, 0x00030004, 0x00060002, 0b0011],
    ["u", "asx", 0xffff0001, 0x00030004, 0x0003fffe, 0b1100],
    ["u", "sax", 0x0005ffff, 0x00030002, 0x00030002, 0b1111],
    ["s", "sax", 0x00050001, 0x00030002, 0x00030004, 0b1111],
    ["s", "sax", 0x0001ffff, 0x00000002, 0xffffffff, 0b0000],
    ["uq", "add8", 0xf0f0f0f0, 0x20202020, 0xffffffff, 0],
    ["uq", "sub8", 0x10101010, 0x20202020, 0x00000000, 0],
    ["q", "add8", 0x7f808080, 0x7fff0101, 0x7f808181, 0],
    ["q", "sub16", 0x80007fff, 0x0001ffff, 0x80007fff, 0],
    ["sh", "add8", 0xffffffff, 0xffffffff, 0xffffffff, 0],
    ["uh", "add8", 0xffffffff, 0xffffffff, 0xffffffff, 0],
    ["uh", "sub8", 0x00000000, 0x01010101, 0xffffffff, 0],
    ["sh", "sub16", 0x7fff8000, 0x8000ffff, 0x7fffc000, 0],
  ] as const)("%s%s edge case", async (prefix, form, rn, rm, result, ge) => {
    const shape = find(prefix, form);
    const run = await machine([armWord(shape.prefix, shape.form), ReturnArm], false);
    const outcome = run({ [Rn]: rn, [Rm]: rm });
    expect([outcome.registers[Rd], outcome.ge]).toEqual([result, ge]);
  });
});
