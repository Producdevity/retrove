import { expect, test } from "vite-plus/test";
import { CpsrBase } from "./guest-cpsr";
import { ItBits, itFromCpsr, itToCpsr } from "./guest-it";

test("every IT state survives the CPSR and touches no other bit", () => {
  for (let it = 0; it <= 0xff; it++) {
    expect(itFromCpsr(itToCpsr(it))).toBe(it);
    expect(itToCpsr(it) & ~ItBits.CpsrMask).toBe(0);
  }
  expect(itToCpsr(0xff)).toBe(ItBits.CpsrMask);
  expect(CpsrBase & ItBits.CpsrMask).toBe(0);
});

test("the else half of an ITE EQ block reads as the architecture lays it out", () => {
  expect(itToCpsr(0x0c)).toBe(0x0c00);
  expect(itFromCpsr(0x60000c30)).toBe(0x0c);
});
