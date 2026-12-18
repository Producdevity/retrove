import { describe, expect, it } from "vite-plus/test";
import { TextDirection, TextGranularity } from "./constants";
import { extend, logicalLines, move } from "./document";
import { atBoundary, enclosing, nextBoundary, nextCharacter, previousCharacter } from "./units";

const TEXT = "hello big world";

describe("text units", () => {
  it("steps over surrogate pairs as one character", () => {
    const text = "a\u{1F600}b";
    expect(nextCharacter(text, 1)).toBe(3);
    expect(previousCharacter(text, 3)).toBe(1);
    expect(nextCharacter(text, 3)).toBe(4);
    expect(previousCharacter(text, 0)).toBe(0);
  });

  it("finds word boundaries and the enclosing word", () => {
    expect(atBoundary(TEXT, 5, TextGranularity.Word, true)).toBe(true);
    expect(atBoundary(TEXT, 3, TextGranularity.Word, true)).toBe(false);
    expect(atBoundary(TEXT, 6, TextGranularity.Word, false)).toBe(true);
    expect(enclosing(TEXT, 8, TextGranularity.Word, true)).toEqual([6, 9]);
    expect(enclosing(TEXT, 5, TextGranularity.Word, true)).toBeUndefined();
    expect(enclosing(TEXT, 5, TextGranularity.Word, false)).toEqual([0, 5]);
  });

  it("treats the document edges as boundaries", () => {
    expect(nextBoundary(TEXT, 10, TextGranularity.Word, true)).toBe(15);
    expect(nextBoundary(TEXT, 15, TextGranularity.Word, true)).toBeUndefined();
    expect(nextBoundary(TEXT, 2, TextGranularity.Word, false)).toBe(0);
  });
});

describe("document movement", () => {
  const text = "ab\ncdef\ng";
  const lines = logicalLines(text);

  it("splits logical lines at newlines", () => {
    expect(lines).toEqual([
      [0, 2],
      [3, 7],
      [8, 9],
    ]);
  });

  it("moves along the text and refuses to leave it", () => {
    expect(move(lines, text.length, 2, TextDirection.Right, 3)).toBe(5);
    expect(move(lines, text.length, 1, TextDirection.Left, 2)).toBeUndefined();
  });

  it("moves between lines keeping the column", () => {
    expect(move(lines, text.length, 1, TextDirection.Down, 1)).toBe(4);
    expect(move(lines, text.length, 6, TextDirection.Down, 1)).toBe(9);
    expect(move(lines, text.length, 1, TextDirection.Up, 1)).toBeUndefined();
  });

  it("extends a position to the line edge", () => {
    expect(extend(lines, text.length, 5, TextDirection.Right)).toEqual([5, 7]);
    expect(extend(lines, text.length, 5, TextDirection.Left)).toEqual([3, 5]);
  });
});
