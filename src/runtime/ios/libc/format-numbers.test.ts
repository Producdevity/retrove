import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { Random } from "../../cpu/translation/differential/random";
import { fixedDigits } from "./decimal-digits";
import { formatFloat, formatInteger } from "./format-numbers";

/** Formats `value` as printf does for `kind`, with an optional precision. */
function print(value: number, kind: string, precision?: number, flags = ""): string {
  const { prefix, s } = formatFloat(value, kind, flags, precision);
  return prefix + s;
}

test("exact ties round to the even digit, as Darwin's printf does", () => {
  assert.deepEqual(
    [0.5, 1.5, 2.5].map((value) => print(value, "f", 0)),
    ["0", "2", "2"],
  );
  assert.deepEqual(
    [print(0.25, "f", 1), print(0.125, "f", 2), print(0.375, "f", 2)],
    ["0.2", "0.12", "0.38"],
  );
  assert.deepEqual(
    [print(2.5, "e", 0), print(0.125, "e", 1), print(2.5, "g", 1)],
    ["2e+00", "1.2e-01", "2"],
  );
  assert.deepEqual([print(2.675, "f", 2), print(1.005, "f", 2)], ["2.67", "1.00"]);
});

test("large values print every digit", () => {
  assert.equal(print(1e23, "f", 1), "99999999999999991611392.0");
  assert.equal(print(2 ** 127, "f", 0), "170141183460469231731687303715884105728");
  assert.equal(print(0.1, "f", 110).length, 112);
});

test("zero, small values and the general form", () => {
  assert.deepEqual(
    [print(0, "f"), print(-0, "e", 2), print(0, "g")],
    ["0.000000", "-0.00e+00", "0"],
  );
  assert.deepEqual([print(5e-324, "e", 3), print(5e-324, "f", 2)], ["4.941e-324", "0.00"]);
  assert.deepEqual(
    [print(123456789.5, "g"), print(0.0001, "g"), print(0.00001, "g")],
    ["1.23457e+08", "0.0001", "1e-05"],
  );
  assert.deepEqual(
    [print(999999.5, "g"), print(100000, "g"), print(1, "g", 3, "#")],
    ["1e+06", "100000", "1.00"],
  );
});

test("fixed text has the exactly rounded digits for ties and ordinary values", () => {
  const random = new Random(9);
  for (let round = 0; round < 3000; round++) {
    const places = random.below(8),
      value = random.coin()
        ? (random.below(100_000) + 1) / 2 ** random.below(10)
        : (random.word() + 1) / 10 ** random.below(12);
    const { digits, point } = fixedDigits(value, places);
    const whole = Math.max(1, point),
      text = digits.padStart(digits.length + whole - point, "0").padEnd(whole + places, "0");
    const expected = text.slice(0, whole) + (places ? "." + text.slice(whole) : "");
    assert.equal(print(value, "f", places), expected, `${value} with ${places} places`);
  }
});

test("integers take the width their length names", () => {
  const integer = (value: number | bigint, kind: string, length?: string): string => {
    const { prefix, s } = formatInteger(value, kind, "", undefined, length);
    return prefix + s;
  };
  assert.deepEqual(
    ["hh", "h", undefined].map((length) => integer(0xffff_ff80, "d", length)),
    ["-128", "-128", "-128"],
  );
  assert.deepEqual(
    ["hh", "h", undefined].map((length) => integer(0xffff_ff80, "u", length)),
    ["128", "65408", "4294967168"],
  );
  assert.equal(integer(0x8000_0000, "d"), "-2147483648");
  assert.equal(integer(1n << 63n, "d", "ll"), "-9223372036854775808");
  assert.equal(integer(1n << 63n, "x", "ll"), "8000000000000000");
});
