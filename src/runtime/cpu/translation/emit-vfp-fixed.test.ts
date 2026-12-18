import { describe, expect, test } from "vite-plus/test";
import { decode } from "./decode-arm";
import { ReturnArm, ReturnThumb, machine } from "./test-machine";

const ToS0 = 0xee000a10,
  FromS0 = 0xee100a10,
  ToD0 = 0xec410b10,
  FromD0 = 0xec510b10;
/** Thumb `vmov s15, r0` and `vmov r0, s15`, first halfword in the low half. */
const ThumbToS15 = 0x0a90ee07,
  ThumbFromS15 = 0x0a90ee17;
const Float = {
  OneAndHalf: 0x3fc00000,
  MinusOneAndHalf: 0xbfc00000,
  MinusTwoPointSevenFive: 0xc0300000,
  Half: 0x3f000000,
  MinusOne: 0xbf800000,
  FiveThousand: 0x459c4000,
  MinusTwoHundred: 0xc3480000,
  Huge: 0x7149f2ca,
  Nan: 0x7fc00000,
} as const;

const single = async (word: number, input: number) =>
  (await machine([ToS0, word, FromS0, ReturnArm], false))({ 0: input }).registers[0];

describe("VFP fixed-point VCVT", () => {
  test.each([
    ["vcvt.s32.f32 #7", 0xeebe0aec, Float.OneAndHalf, 192],
    ["rounds toward zero", 0xeebe0aec, Float.MinusTwoPointSevenFive, 0xfffffea0],
    ["saturates s32", 0xeebe0aec, Float.Huge, 0x7fffffff],
    ["NaN gives zero", 0xeebe0aec, Float.Nan, 0],
    ["vcvt.u16.f32 #4", 0xeebf0a46, Float.OneAndHalf, 24],
    ["saturates u16", 0xeebf0a46, Float.FiveThousand, 0xffff],
    ["negative u16 is zero", 0xeebf0a46, Float.MinusOne, 0],
    ["vcvt.s16.f32 #8", 0xeebe0a44, Float.OneAndHalf, 384],
    ["saturates s16 and sign-extends", 0xeebe0a44, Float.MinusTwoHundred, 0xffff8000],
    ["vcvt.u32.f32 #32", 0xeebf0ac0, Float.Half, 0x80000000],
    ["vcvt.f32.s32 #16", 0xeeba0ac8, 0xfffe8000, Float.MinusOneAndHalf],
    ["vcvt.f32.u16 #4 reads the low half", 0xeebb0a46, 0xabcd0018, Float.OneAndHalf],
    ["vcvt.f32.s16 #1 sign-extends", 0xeeba0a67, 0x1234fffd, Float.MinusOneAndHalf],
  ])("%s", async (_, word, input, expected) => {
    expect(await single(word, input)).toBe(expected);
  });

  test("double forms extend the fixed value into the whole register and read its low word", async () => {
    const toFixed = await machine([ToD0, 0xeebe0bc8, FromD0, ReturnArm], false);
    expect(toFixed({ 0: 0, 1: 0xbff80000 }).registers.slice(0, 2)).toEqual([
      0xfffe8000, 0xffffffff,
    ]);
    const fromFixed = await machine([ToD0, 0xeeba0bc8, FromD0, ReturnArm], false);
    expect(fromFixed({ 0: 0xfffe8000, 1: 0x12345678 }).registers.slice(0, 2)).toEqual([
      0, 0xbff80000,
    ]);
  });

  test("Thumb-2 shares the encoding", async () => {
    const run = async (word: number, input: number) =>
      (await machine([ThumbToS15, word, ThumbFromS15, ReturnThumb], true))({ 0: input })
        .registers[0];
    expect(await run(0x7aeceefe, Float.OneAndHalf)).toBe(192);
    expect(await run(0x7acceefa, 384)).toBe(Float.OneAndHalf);
  });

  test("a fraction wider than the operand is unsupported", () => {
    // A 16-bit form with imm4:i = 19 would need a negative fraction count.
    expect(decode(0xeebe0a69, 0).kind).toBe("unsupported");
    expect(decode(0xeebe0a44, 0)).toMatchObject({ kind: "vfixed", half: true, fraction: 8 });
  });
});
