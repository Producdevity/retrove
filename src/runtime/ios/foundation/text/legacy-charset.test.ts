import { describe, expect, test } from "vite-plus/test";
import type { CharsetName } from "./charset-variants";
import { legacyCharset } from "./legacy-charset";
import { encodeLegacy } from "./legacy-encodings";

const hex = (bytes: Iterable<number>) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const bytes = (text: string) =>
  Uint8Array.from(text.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
const decode = (name: CharsetName, text: string) => legacyCharset(name)?.decode(bytes(text));
const encode = (name: CharsetName, text: string) =>
  hex(
    Array.from(text).flatMap((c) => [
      ...(legacyCharset(name)?.encode(c.codePointAt(0) ?? 0) ?? []),
    ]),
  );

describe("legacy charsets", () => {
  test.each<[CharsetName, string, string]>([
    ["cp932", "日本語ｱ~\\", "93fa967b8cea" + "b1" + "7e5c"],
    ["euc-jp", "日本語", "c6fccbdcb8ec"],
    ["gbk", "中文鏡", "d6d0cec4e752"],
    ["gb18030", "中é😀", "d6d0a8a69439fc36"],
    ["big5", "中文十", "a4a4a4e5a451"],
    ["euc-kr", "한글", "c7d1b1db"],
    ["koi8-r", "Привет", "f0d2c9d7c5d4"],
    ["windows-1251", "Привет", "cff0e8e2e5f2"],
    ["iso-8859-9", "ığ\u0080", "fdf080"],
    ["iso-8859-15", "€", "a4"],
  ])("%s holds %s", (name, text, encoded) => {
    expect(encode(name, text)).toBe(encoded);
    expect(decode(name, encoded)).toBe(text);
  });

  test("bytes that are cut short or unassigned are no text", () => {
    expect(decode("cp932", "93")).toBeNull();
    expect(decode("cp932", "8120")).toBeNull();
    expect(decode("gb18030", "9439fc")).toBeNull();
    expect(decode("windows-1252", "81")).toBeNull();
    expect(decode("gb2312", "e752")).toBeNull();
    expect(decode("gb2312", "d6d0")).toBe("中");
  });

  test("a character without a place has no bytes", () => {
    expect(encodeLegacy("中é", 0x0a01)).toBeNull();
    expect(encodeLegacy("鏡", 0x0930)).toBeNull();
    expect(encodeLegacy("x", 0x0bff)).toBeNull();
  });

  test("JIS and Microsoft read six places differently, and accept each other's text", () => {
    expect(decode("cp932", "8160")).toBe("\uff5e");
    expect(decode("cp932-jis", "8160")).toBe("\u301c");
    for (const name of ["cp932", "cp932-jis"] as const)
      expect(encode(name, "\u301c\uff5e")).toBe("81608160");
    expect(decode("shift-jis-strict", "5c7e")).toBe("¥‾");
    expect(encode("shift-jis-strict", "\\")).toBe("");
    expect(decode("shift-jis-strict", "8740")).toBeNull();
  });
});
