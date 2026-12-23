import { describe, expect, it } from "vite-plus/test";
import { defaultFont } from "../fonts";
import { layoutAttributed, type LayoutOptions, type ParagraphLayout, type Style } from "./layout";
import { lineLeft } from "./drawing";

const paragraph = (values: Partial<ParagraphLayout> = {}): ParagraphLayout => ({
  ...{ firstIndent: 0, headIndent: 0, tailIndent: 0, heightMultiple: 0 },
  ...{ before: 0, after: 0, tabs: undefined, tabInterval: 0 },
  ...values,
});
const style = (extra: Partial<Style> = {}): Style => ({
  font: { ...defaultFont, size: 10 },
  ...{ color: "black", background: undefined, underline: false, strikethrough: false },
  ...{ kern: 0, baseline: 0, shadow: undefined, alignment: 0, lineBreak: 0, lineSpacing: 0 },
  ...{ minimumLineHeight: 0, maximumLineHeight: 0 },
  ...extra,
});
/** Every character is as wide as its font size. */
const measure = (text: string, each: Style) =>
  each.attachment ? each.attachment.width * text.length : text.length * each.font.size;
const lay = (text: string, each: Style, options: Partial<LayoutOptions> = {}) =>
  layoutAttributed(
    text,
    [{ start: 0, length: text.length, style: each }],
    { width: 100, maximumLines: 0, ...options },
    measure,
  );
const texts = (lines: ReturnType<typeof lay>) =>
  lines.map((line) => line.pieces.map((piece) => piece.text).join(""));

describe("LineFlow", () => {
  it("covers every character with one line, spaces and breaks included", () => {
    const lines = lay("aa bb cc\ndd", style(), { width: 60 });
    expect(lines.map((line) => [line.start, line.length])).toEqual([
      [0, 6],
      [6, 3],
      [9, 2],
    ]);
    expect(lines.map((line) => line.top)).toEqual([0, 12, 24]);
  });
  it("breaks a word that is wider than a line", () => {
    expect(texts(lay("abcdefg", style(), { width: 30 }))).toEqual(["abc", "def", "g"]);
  });
  it("fills lines to the last character in character mode", () => {
    expect(texts(lay("aa bbbb", style({ lineBreak: 1 }), { width: 40 }))).toEqual(["aa b", "bbb"]);
  });
  it("indents lines and keeps the space around paragraphs", () => {
    const indented = style({
      alignment: 2,
      paragraph: paragraph({
        firstIndent: 20,
        headIndent: 10,
        tailIndent: -5,
        before: 3,
        after: 4,
      }),
    });
    const lines = lay("aaa bbb\nc", indented, { width: 65 });
    expect(texts(lines)).toEqual(["aaa", "bbb", "c"]);
    expect(lines.map((line) => line.x)).toEqual([20, 10, 20]);
    expect(lines.map((line) => line.top)).toEqual([0, 12, 12 + 12 + 4 + 3]);
    expect(lines.map((line) => lineLeft(line, 65))).toEqual([30, 30, 50]);
  });
  it("scales line heights by the multiple", () => {
    const [line] = lay("a", style({ paragraph: paragraph({ heightMultiple: 2 }) }));
    expect(line?.height).toBeCloseTo(24);
  });
  it("moves the text after a tab to its stop", () => {
    const tabbed = style({
      paragraph: paragraph({
        tabs: [
          { location: 40, alignment: 0 },
          { location: 90, alignment: 2 },
        ],
      }),
    });
    const [line] = lay("a\tb\tcd", tabbed);
    expect(line?.pieces.map((piece) => piece.width)).toEqual([10, 30, 10, 20, 20]);
    expect(line?.width).toBe(90);
  });
  it("uses stops 28 points apart when a paragraph has none", () => {
    expect(lay("a\tb", style())[0]?.width).toBe(38);
  });
  it("cuts the last allowed line with an ellipsis", () => {
    const [line, more] = lay("aa bb cc", style(), { width: 50, maximumLines: 1, truncation: 4 });
    expect(more).toBeUndefined();
    expect(line?.pieces.map((piece) => piece.text).join("")).toBe("aa b…");
    expect(line?.hidden).toEqual([4, 4]);
  });
  it("cuts the head or the middle of a single line", () => {
    expect(texts(lay("abcdefgh", style({ lineBreak: 3 }), { width: 50 }))).toEqual(["…efgh"]);
    expect(texts(lay("abcdefgh", style({ lineBreak: 5 }), { width: 50 }))).toEqual(["ab…gh"]);
  });
  it("sizes a line by its attachments", () => {
    const [line] = lay("\ufffc", style({ attachment: { width: 30, height: 40, y: -8 } }));
    expect(line).toMatchObject({ width: 30, height: 40, baseline: 32 });
  });
  it("asks where a line may go", () => {
    const lines = lay("aa bb", style(), {
      fragment: (y) => (y < 12 ? { x: 50, y, width: 20 } : { x: 0, y: y + 5, width: 100 }),
    });
    expect(lines.map((line) => [line.x, line.top])).toEqual([
      [50, 0],
      [0, 17],
    ]);
  });
});
