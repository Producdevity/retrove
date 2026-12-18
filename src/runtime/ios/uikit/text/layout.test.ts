import { describe, expect, it } from "vite-plus/test";
import { defaultFont } from "../fonts";
import { layoutAttributed, layoutSize, type Style, type StyledRun } from "./layout";

const style = (size = 10, extra: Partial<Style> = {}): Style => ({
  font: { ...defaultFont, size },
  color: "black",
  background: undefined,
  underline: false,
  strikethrough: false,
  kern: 0,
  baseline: 0,
  shadow: undefined,
  alignment: 0,
  lineBreak: 0,
  lineSpacing: 0,
  minimumLineHeight: 0,
  maximumLineHeight: 0,
  ...extra,
});
const measure = (text: string, each: Style) => text.length * each.font.size;
const one = (text: string, each = style()): StyledRun[] => [
  { start: 0, length: text.length, style: each },
];

describe("layoutAttributed", () => {
  it("wraps at words and trims the spaces at the break", () => {
    const lines = layoutAttributed(
      "aa bb cc",
      one("aa bb cc"),
      { width: 60, maximumLines: 0 },
      measure,
    );
    expect(lines.map((line) => line.pieces.map((piece) => piece.text).join(""))).toEqual([
      "aa bb",
      "cc",
    ]);
    expect(lines[0]?.width).toBe(50);
  });
  it("keeps one line when wrapping is off by clipping", () => {
    const clip = style(10, { lineBreak: 2 });
    const lines = layoutAttributed(
      "aa bb cc",
      one("aa bb cc", clip),
      { width: 20, maximumLines: 0 },
      measure,
    );
    expect(lines).toHaveLength(1);
  });
  it("breaks at newlines and keeps blank lines", () => {
    const lines = layoutAttributed(
      "a\n\nb",
      one("a\n\nb"),
      { width: 100, maximumLines: 0 },
      measure,
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]?.pieces).toEqual([]);
  });
  it("measures mixed styles per piece and sizes lines by the largest font", () => {
    const runs: StyledRun[] = [
      { start: 0, length: 2, style: style(10) },
      { start: 2, length: 2, style: style(20) },
    ];
    const [line] = layoutAttributed("abcd", runs, { width: 1000, maximumLines: 0 }, measure);
    expect(line?.width).toBe(2 * 10 + 2 * 20);
    expect(line?.height).toBeCloseTo(24);
  });
  it("limits the lines and adds paragraph line spacing between them", () => {
    const spaced = style(10, { lineSpacing: 4 });
    const lines = layoutAttributed(
      "a b c",
      one("a b c", spaced),
      { width: 10, maximumLines: 2 },
      measure,
    );
    expect(lines).toHaveLength(2);
    expect(layoutSize(lines)[1]).toBeCloseTo(12 + 4 + 12);
  });
});
