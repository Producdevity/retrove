import { expect, test } from "vite-plus/test";
import { decodeVarints, encodeVarints } from "./varints";

test("packed integers use groups of seven bits, lowest first", () => {
  const packed = Uint8Array.of(2, 3, 0xac, 2, 2);
  expect(encodeVarints([2, 3, 300, 2])).toEqual(packed);
  expect(decodeVarints(packed)).toEqual([2, 3, 300, 2]);
  const largest = Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0x0f);
  expect(encodeVarints([0xffffffff, 0])).toEqual(Uint8Array.of(...largest, 0));
  expect(decodeVarints(largest)).toEqual([0xffffffff]);
  expect(decodeVarints(new Uint8Array())).toEqual([]);
});
test("packed integers that end early or need more than 32 bits are refused", () => {
  expect(() => decodeVarints(Uint8Array.of(2, 0xac))).toThrow(/cut short/);
  expect(() => decodeVarints(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0x1f))).toThrow(/32 bits/);
  expect(() => decodeVarints(new Uint8Array(64).fill(0x80))).toThrow(/32 bits/);
});
