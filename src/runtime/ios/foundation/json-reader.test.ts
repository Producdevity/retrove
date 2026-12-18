import { expect, test } from "vite-plus/test";
import { decodeJsonText } from "./json-text";
import { JsonSyntaxError, parseJson } from "./json-reader";

const MAX_DEPTH = 512;

test("numbers keep whether they were written as integers", () => {
  expect(parseJson("[1,1.0,1e2,-0,9007199254740993]")).toEqual({
    kind: "array",
    items: [
      { kind: "number", value: 1, integer: true },
      { kind: "number", value: 1, integer: false },
      { kind: "number", value: 100, integer: false },
      { kind: "number", value: -0, integer: false },
      { kind: "number", value: 9007199254740993n, integer: true },
    ],
  });
});

test("objects keep entry order and duplicate keys", () => {
  expect(parseJson('{"b":null,"a":[],"b":true}')).toEqual({
    kind: "object",
    entries: [
      ["b", null],
      ["a", { kind: "array", items: [] }],
      ["b", true],
    ],
  });
});

test("syntax errors report the character index", () => {
  expect(() => parseJson("[1,]")).toThrow(new JsonSyntaxError("Invalid value", 3));
  expect(() => parseJson("")).toThrow("No value.");
  expect(() => parseJson("[".repeat(MAX_DEPTH + 1))).toThrow(/Too many nested/);
});

test("data is decoded by byte order mark or NUL pattern", () => {
  const bytes = (...values: number[]) => Uint8Array.from(values);
  expect(decodeJsonText(bytes(0x5b, 0x5d))).toBe("[]");
  expect(decodeJsonText(bytes(0xef, 0xbb, 0xbf, 0x5b, 0x5d))).toBe("[]");
  expect(decodeJsonText(bytes(0x5b, 0, 0x5d, 0))).toBe("[]");
  expect(decodeJsonText(bytes(0, 0x5b, 0, 0x5d))).toBe("[]");
  expect(decodeJsonText(bytes(0x5b, 0, 0, 0, 0x5d, 0, 0, 0))).toBe("[]");
  expect(decodeJsonText(bytes(0, 0, 0, 0x5b, 0, 0, 0, 0x5d))).toBe("[]");
  expect(decodeJsonText(bytes(0xc3, 0x28))).toBeUndefined();
  expect(decodeJsonText(bytes(0xff, 0xfe, 0, 0, 0x5b, 0, 0))).toBeUndefined();
});
