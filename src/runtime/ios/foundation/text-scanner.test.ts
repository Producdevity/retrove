import { expect, test } from "vite-plus/test";
import { CharacterSet } from "./character-set";
import { TextScanner } from "./text-scanner";

// Results captured from Apple's NSScanner through an independent Objective-C executable.
const nativeCases = [
  { source: "iPhone5,1", value: null, location: 0, atEnd: false },
  { source: "  - 42tail", value: -42, location: 6, atEnd: false },
  { source: "+", value: null, location: 0, atEnd: false },
  { source: "  214748364999tail", value: 2147483647, location: 14, atEnd: false },
  { source: "-214748364999", value: -2147483648, location: 13, atEnd: true },
  { source: "١٢٣", value: 123, location: 3, atEnd: true },
  { source: "  x", value: null, location: 0, atEnd: false },
  { source: "\u200B5", value: 5, location: 2, atEnd: true },
  { source: "\uFEFF5", value: null, location: 0, atEnd: false },
];
for (const native of nativeCases) {
  test(`matches Foundation integer scanning for ${JSON.stringify(native.source)}`, () => {
    const scanner = new TextScanner(native.source);
    expect(scanner.integer()).toBe(native.value);
    expect(scanner.location).toBe(native.location);
    expect(scanner.atEnd).toBe(native.atEnd);
  });
}

test("parses the hardware identifier using a decimal character set and sequential scans", () => {
  const scanner = new TextScanner("iPhone5,1");
  const digits = CharacterSet.decimal();
  expect(scanner.characters(digits, true)).toBe("iPhone");
  expect(scanner.integer()).toBe(5);
  expect(scanner.string(",")).toBe(",");
  expect(scanner.integer()).toBe(1);
  expect(scanner.atEnd).toBe(true);
});

test("a nil skipped set preserves spaces and locations use UTF-16 units", () => {
  const scanner = new TextScanner("🎮 12");
  scanner.skipped = CharacterSet.empty();
  scanner.location = "🎮".length;
  expect(scanner.integer()).toBeNull();
  expect(scanner.characters(CharacterSet.characters(" "))).toBe(" ");
  expect(scanner.integer()).toBe(12);
});

test("failed scans preserve position and case sensitivity can be changed", () => {
  const scanner = new TextScanner("  Alpha,BETA");
  expect(scanner.string("missing")).toBeNull();
  expect(scanner.location).toBe(0);
  expect(scanner.string("alpha")).toBe("Alpha");
  expect(scanner.string(",")).toBe(",");
  scanner.caseSensitive = true;
  expect(scanner.string("beta")).toBeNull();
  expect(scanner.string("BETA")).toBe("BETA");
});

for (const [source, value, location] of [
  [" 0xff!", 255, 5],
  ["-1", null, 0],
  ["+FF", null, 0],
  ["0x", 0, 1],
  ["0xg", 0, 1],
  ["  ff", 255, 4],
  ["FFFFFFFFF", 4294967295, 9],
  ["١٢", null, 0],
  ["0XAB", 171, 4],
  [" ff 00", 255, 3],
  ["0x 12", 0, 1],
] as const)
  test(`matches Foundation hexadecimal scanning for ${source}`, () => {
    const scanner = new TextScanner(source);
    expect(scanner.hexInteger()).toBe(value);
    expect(scanner.location).toBe(location);
  });

// Results captured from Apple's NSScanner through an independent Objective-C executable.
const wideCases = [
  { source: "123", signed: 123n, unsigned: 123n, hex: 0x123n, location: 3 },
  { source: "-5", signed: -5n, unsigned: null, hex: null, location: 2 },
  { source: "- 5", signed: -5n, unsigned: null, hex: null, location: 3 },
  { source: "+7", signed: 7n, unsigned: 7n, hex: null, location: 2 },
  { source: "0x1F", signed: 0n, unsigned: 0n, hex: 0x1fn, location: 4 },
  { source: "abc", signed: null, unsigned: null, hex: 0xabcn, location: 3 },
  {
    source: "9223372036854775808",
    signed: 2n ** 63n - 1n,
    unsigned: 2n ** 63n,
    hex: 2n ** 64n - 1n,
    location: 19,
  },
  {
    source: "-99999999999999999999",
    signed: -(2n ** 63n),
    unsigned: null,
    hex: null,
    location: 21,
  },
] as const;
for (const native of wideCases) {
  test(`matches Foundation 64-bit scanning for ${JSON.stringify(native.source)}`, () => {
    const scan = (read: (scanner: TextScanner) => bigint | null) => {
      const scanner = new TextScanner(native.source);
      return { value: read(scanner), location: scanner.location };
    };
    expect(scan((scanner) => scanner.longLong()).value).toBe(native.signed);
    expect(scan((scanner) => scanner.unsignedLongLong()).value).toBe(native.unsigned);
    const hex = scan((scanner) => scanner.hexLongLong());
    expect(hex.value).toBe(native.hex);
    if (native.hex !== null) expect(hex.location).toBe(native.location);
  });
}

test("hexadecimal floats need a 0x prefix and a digit before the point", () => {
  const scan = (source: string) => {
    const scanner = new TextScanner(source);
    return { value: scanner.hexFloat(), location: scanner.location };
  };
  expect(scan("-0x1.8p-1")).toEqual({ value: -0.75, location: 9 });
  expect(scan("0xAp")).toEqual({ value: 10, location: 3 });
  expect(scan("0x1.fffp+4x")).toEqual({ value: 31.99609375, location: 10 });
  for (const source of ["1p3", "ff", "0x.8", "inf"])
    expect(scan(source)).toEqual({ value: null, location: 0 });
});

test("a decimal separator replaces the point in floating point scans", () => {
  const scanner = new TextScanner("1,5.5");
  scanner.decimalSeparator = ",";
  expect(scanner.decimal()).toBe(1.5);
  expect(scanner.location).toBe(3);
  expect(scanner.decimal()).toBeNull();
});
