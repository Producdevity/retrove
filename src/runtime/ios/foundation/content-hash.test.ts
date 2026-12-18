import { expect, test } from "vite-plus/test";
import { doubleHash, integerHash, numericHash, stringHash } from "./content-hash";

test("string hashes follow CFStringHash for short and sampled long strings", () => {
  expect(stringHash("")).toBe(0);
  expect(stringHash("a")).toBe(1062);
  expect(stringHash("alpha")).toBe(stringHash("alp" + "ha"));
  expect(stringHash("alpha")).not.toBe(stringHash("alphb"));
  const long = "x".repeat(200);
  expect(stringHash(long)).toBe(stringHash("x".repeat(200)));
  expect(stringHash(long.slice(0, 150) + "y" + long.slice(151))).toBe(stringHash(long));
});
test("numbers that compare equal hash alike, whatever their storage", () => {
  expect(integerHash(1)).toBe(2654435761);
  expect(doubleHash(1)).toBe(integerHash(1));
  expect(numericHash(true)).toBe(numericHash(1));
  expect(numericHash(BigInt(-7))).toBe(numericHash(7));
  expect(numericHash(2.5)).not.toBe(numericHash(2));
  expect(doubleHash(Number.NaN)).toBe(0);
});
