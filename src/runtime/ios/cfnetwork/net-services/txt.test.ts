import { describe, expect, test } from "vite-plus/test";
import { buildTxt, parseTxt } from "./txt";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("TXT records", () => {
  test("round-trip keys with values, empty values and binary values", () => {
    const record = buildTxt([
      ["path", bytes("/index")],
      ["flag", new Uint8Array()],
      ["raw", Uint8Array.of(0, 255)],
    ]);
    const parsed = record && parseTxt(record);
    expect([...(parsed?.keys() ?? [])]).toEqual(["path", "flag", "raw"]);
    expect(parsed?.get("raw")).toEqual(Uint8Array.of(0, 255));
    expect(parsed?.get("flag")).toEqual(new Uint8Array());
  });
  test("an empty set is the single zero byte", () => {
    expect(buildTxt([])).toEqual(Uint8Array.of(0));
    expect(parseTxt(Uint8Array.of(0))?.size).toBe(0);
  });
  test("a key without equals parses as an empty value and the first duplicate wins", () => {
    const parsed = parseTxt(
      Uint8Array.of(...[3, ...bytes("a=1"), 3, ...bytes("a=2"), 1, ...bytes("b")]),
    );
    expect(parsed?.get("a")).toEqual(bytes("1"));
    expect(parsed?.get("b")).toEqual(new Uint8Array());
  });
  test("overruns, bad keys, long entries and duplicate keys are rejected", () => {
    expect(parseTxt(Uint8Array.of(5, 97))).toBeUndefined();
    expect(buildTxt([["", bytes("x")]])).toBeUndefined();
    expect(buildTxt([["a=b", bytes("x")]])).toBeUndefined();
    expect(buildTxt([["k", new Uint8Array(254)]])).toBeUndefined();
    expect(buildTxt([["k", new Uint8Array(253)]])?.length).toBe(256);
    expect(
      buildTxt([
        ["Key", bytes("1")],
        ["key", bytes("2")],
      ]),
    ).toBeUndefined();
  });
});
