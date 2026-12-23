import { expect, test } from "vite-plus/test";
import { versionFor } from "./codewords";
import { divisor, remainder } from "./field";
import { qrModules } from "./code";

test("error correction bytes match the worked example of the standard", () => {
  // ISO 18004, annex I: 01234567 in version 1-M.
  const data = [
    0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11,
  ];
  expect(remainder(data, divisor(10))).toEqual([
    0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55,
  ]);
});

test("versions hold as many bytes as the standard lists", () => {
  expect([17, 18, 2953, 2954].map((length) => versionFor(length, "L"))).toEqual([
    1,
    2,
    40,
    undefined,
  ]);
  expect([14, 213, 214, 2331].map((length) => versionFor(length, "M"))).toEqual([1, 10, 11, 40]);
  expect([11, 1663].map((length) => versionFor(length, "Q"))).toEqual([1, 40]);
  expect([7, 1273].map((length) => versionFor(length, "H"))).toEqual([1, 40]);
});

test("a code has its finders, timing patterns and format", () => {
  const rows = qrModules(new TextEncoder().encode("http://example.com"), "M");
  if (!rows) throw new Error("No code");
  const line = (row: readonly boolean[] | undefined) =>
    (row ?? []).map((dark) => (dark ? "#" : ".")).join("");
  expect(rows.length).toBe(25);
  expect(line(rows[0]).slice(0, 8)).toBe("#######.");
  expect(line(rows[0]).slice(-8)).toBe(".#######");
  expect(line(rows[6])).toBe("#######.#.#.#.#.#.#######");
  expect(qrModules(new Uint8Array(1), "X")).toBeUndefined();
  expect(qrModules(new Uint8Array(3000), "L")).toBeUndefined();
});
