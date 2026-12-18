import { describe, expect, test } from "vite-plus/test";
import { ReturnArm, ReturnThumb, machine } from "./test-machine";

const AllOnes = 0xffffffff;

describe("SEL", () => {
  test.each([
    [0b0000, 0x44332211],
    [0b1111, 0xaabbccdd],
    [0b0101, 0x44bb22dd],
    [0b1010, 0xaa33cc11],
    [0b0001, 0x443322dd],
    [0b1000, 0xaa332211],
  ])("GE %s picks bytes from rn where set", async (ge, expected) => {
    // sel r2, r0, r1 as ARM, then as Thumb
    for (const [words, thumb] of [
      [[0xe6802fb1, ReturnArm], false],
      [[0xf281faa0, ReturnThumb], true],
    ] as const) {
      const run = await machine(words, thumb);
      const outcome = run({ 0: 0xaabbccdd, 1: 0x44332211 }, ge);
      expect(outcome.registers[2]).toBe(expected);
      expect(outcome.ge).toBe(ge);
    }
  });

  test("a destination that aliases rn or rm keeps both sources", async () => {
    const intoRn = await machine([0xe6800fb1, ReturnArm], false);
    expect(intoRn({ 0: 0xaabbccdd, 1: 0x44332211 }, 0b0011).registers[0]).toBe(0x4433ccdd);
    const intoRm = await machine([0xe6801fb1, ReturnArm], false);
    expect(intoRm({ 0: 0xaabbccdd, 1: 0x44332211 }, 0b0011).registers[1]).toBe(0x4433ccdd);
  });

  test("is conditional like any ARM instruction", async () => {
    // seleq r2, r0, r1: Z is clear, so r2 is left alone
    const run = await machine([0x06802fb1, ReturnArm], false);
    expect(run({ 0: 1, 1: 2, 2: 7 }, 0b1111).registers[2]).toBe(7);
  });
});

describe("word-at-a-time zero byte search", () => {
  test.each([
    ["no zero byte", 0x61626364, 0],
    ["zero in the lowest byte", 0x61626300, 0x000000ff],
    ["zero in a middle byte", 0x61006364, (0x00ff0000 >>> 8) << 8],
    ["zero in the top byte", 0x00616263, 0xff000000],
    ["all zero", 0, AllOnes],
  ])("Thumb UADD8 r2, r2, r12; SEL r2, r4, r12: %s", async (_, word, expected) => {
    // uadd8 r2, r2, r12; sel r2, r4, r12; bx lr
    const run = await machine([0xf24cfa82, 0xf28cfaa4, ReturnThumb], true);
    const outcome = run({ 2: word, 4: 0, 12: AllOnes });
    expect(outcome.registers[2]).toBe(expected >>> 0);
  });

  test("the same idiom in ARM", async () => {
    // uadd8 r2, r2, ip; sel r2, r4, ip; bx lr
    const run = await machine([0xe6522f9c, 0xe6842fbc, ReturnArm], false);
    expect(run({ 2: 0x61006364, 4: 0, 12: AllOnes }).registers[2]).toBe(0x00ff0000);
  });
});

describe("USAD8", () => {
  test.each([
    ["arm usad8", [0xe781f312], false, 0x01ff8000, 0x02007f01, 1 + 255 + 1 + 1],
    ["arm usada8", [0xe7814312], false, 0x01ff8000, 0x02007f01, 1 + 255 + 1 + 1 + 100],
    ["thumb usad8", [0xf103fb72], true, 0x01ff8000, 0x02007f01, 1 + 255 + 1 + 1],
    ["thumb usada8", [0x4103fb72], true, 0x01ff8000, 0x02007f01, 1 + 255 + 1 + 1 + 100],
    ["identical operands", [0xe781f312], false, 0x12345678, 0x12345678, 0],
  ])("%s", async (_, instruction, thumb, rn, rm, expected) => {
    // usad8 r1, r2, r3 or usada8 r1, r2, r3, r4
    const run = await machine([...instruction, thumb ? ReturnThumb : ReturnArm], thumb);
    expect(run({ 2: rn, 3: rm, 4: 100 }).registers[1]).toBe(expected);
  });
});
