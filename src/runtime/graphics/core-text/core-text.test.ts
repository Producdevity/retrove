import { describe, expect, it } from "vite-plus/test";
import { doubleBits, floatBits, floatFromBits } from "../../ios/abi/scalars";
import { createFont } from "./fonts";
import { QuartzTable } from "../core-graphics/quartz-table";
import { InstalledFonts } from "../fonts/installed";
import type { TextCanvas } from "../core-graphics/text";
import type { CoreTextHost, CoreTextPlatform, HostAttributed } from "./host";
import { coreText } from "./index";
import { layoutLines, layoutSingleLine, type AttributedInput } from "./layout";

const CHAR_WIDTH = 10;
const measure = (_font: unknown, text: string) => text.length * CHAR_WIDTH;
const helvetica = createFont("Helvetica", 20);

function input(text: string): AttributedInput {
  if (!helvetica) throw new Error("Helvetica is missing");
  return { text, runs: [{ start: 0, length: text.length, font: helvetica, color: undefined }] };
}
function ranges(text: string, width: number): string[] {
  return layoutLines(input(text), width, measure).map((line) =>
    text.slice(line.start, line.start + line.length),
  );
}

describe("fonts", () => {
  it("scales the Helvetica metrics and falls back to it", () => {
    expect(helvetica?.ascent).toBeCloseTo(15.4);
    expect(helvetica?.descent).toBeCloseTo(4.6);
    expect(createFont("NoSuchFont", 0)?.postScript).toBe("Helvetica");
    expect(createFont("NoSuchFont", 0)?.size).toBe(12);
    expect(createFont("Helvetica Neue", 10)?.postScript).toBe("HelveticaNeue");
    expect(createFont("arial", 10)?.postScript).toBe("ArialMT");
  });
});

describe("line layout", () => {
  it("wraps at spaces and keeps trailing spaces on the line", () => {
    expect(ranges("Hello world foo bar baz", 100)).toEqual(["Hello ", "world foo ", "bar baz"]);
  });
  it("breaks a word wider than the line between characters", () => {
    expect(ranges("Supercalifragilistic", 60)).toEqual(["Superc", "alifra", "gilist", "ic"]);
  });
  it("ends lines at paragraph breaks and keeps blank paragraphs", () => {
    expect(ranges("A\nB\n\nC", 1000)).toEqual(["A\n", "B\n", "\n", "C"]);
    expect(ranges("Hello\n", 1000)).toEqual(["Hello\n"]);
    expect(ranges("", 1000)).toEqual([]);
  });
  it("measures trailing whitespace and reserves whole points per line", () => {
    const [line] = layoutLines(input("Hello "), 1000, measure);
    expect(line?.width).toBe(6 * CHAR_WIDTH);
    expect(line?.trailing).toBe(CHAR_WIDTH);
    expect((line?.above ?? 0) + (line?.below ?? 0)).toBe(24);
  });
  it("lays a whole string on one line", () => {
    const line = layoutSingleLine(input("A\nB"), measure);
    expect(line.width).toBe(2 * CHAR_WIDTH);
    expect(line.length).toBe(3);
  });
});

const POINT_FLOATS = 2;
const WORD = 4;
function platform(attributed: HostAttributed, box: readonly [number, number, number, number]) {
  const memory = new Uint8Array(1024);
  let next = 16;
  const view = new DataView(memory.buffer);
  const drawn: string[] = [];
  const host: CoreTextHost = {
    attributed: async () => attributed,
    text: () => "Helvetica",
    string: () => 1,
    array: (pointers) => pointers.length + 100,
    fontError: async () => 1,
    retain: (pointer) => pointer,
    release: () => {},
    font: () => undefined,
    color: () => undefined,
    paragraph: () => undefined,
    tabs: () => undefined,
    descriptor: () => undefined,
    defaultTabs: async () => 0,
  };
  const state = {
    font: 0,
    size: 12,
    mode: 0,
    x: 5,
    y: 7,
    matrix: [1, 0, 0, 1] as [number, number, number, number],
    spacing: 0,
    selected: undefined,
  };
  const record =
    (name: string) =>
    (...values: unknown[]) =>
      void drawn.push(`${name} ${values.join(",")}`);
  const canvas: TextCanvas = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    letterSpacing: "0px",
    fillRect: () => undefined,
    textAlign: "left",
    textBaseline: "alphabetic",
    measureText: () => {
      throw new Error("Drawing does not measure");
    },
    fillText: record("fillText"),
    strokeText: record("strokeText"),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    scale: record("scale"),
    transform: record("transform"),
  };
  const fake: CoreTextPlatform = {
    host,
    measurer: { width: (_css, text) => measure(undefined, text), ink: () => [0, 0, 0, 0] },
    installed: new InstalledFonts(),
    graphicsFonts: new QuartzTable({ allocate: () => 0, free: () => {} }),
    readFile: async () => undefined,
    urlPath: async () => null,
    memory: {
      allocate: () => (next += 16),
      free: () => {},
      read: (pointer, length) => memory.slice(pointer, pointer + length),
      write: (pointer, bytes) => memory.set(bytes, pointer),
    },
    color: () => undefined,
    pathBox: () => box,
    textState: () => state,
    paint: (_context, draw) => {
      draw(canvas);
      return true;
    },
  };
  return { fake, view, drawn, state };
}
const args =
  (...values: number[]) =>
  (index: number) =>
    values[index] ?? 0;

describe("CoreText imports", () => {
  const attributed: HostAttributed = {
    text: "Hello world foo bar baz",
    runs: [{ start: 0, length: 23, font: 0, color: 0, paragraph: 0, attributes: 0 }],
  };
  it("measures, frames and draws a paragraph", async () => {
    const { fake, view, drawn, state } = platform(attributed, [0, 0, 100, 1000]);
    const text = coreText(fake);
    const call = (name: string, ...values: number[]) => text.imports[name]?.(args(...values));
    const setter = await call("_CTFramesetterCreateWithAttributedString", 9);
    expect(setter).toBeTruthy();
    const dest = 512;
    call(
      "_CTFramesetterSuggestFrameSizeWithConstraints",
      dest,
      Number(setter),
      0,
      0,
      0,
      floatBits(100),
      floatBits(1000),
      640,
    );
    expect(floatFromBits(view.getUint32(dest, true))).toBe(90);
    expect(floatFromBits(view.getUint32(dest + WORD, true))).toBe(45);
    expect(view.getInt32(640, true)).toBe(0);
    expect(view.getInt32(644, true)).toBe(23);

    const frame = Number(call("_CTFramesetterCreateFrame", Number(setter), 0, 0, 77));
    expect(call("_CTFrameGetLines", frame)).toBe(103);
    call("_CTFrameGetLineOrigins", frame, 0, 0, 700);
    expect(floatFromBits(view.getUint32(700 + WORD, true))).toBe(988);
    expect(floatFromBits(view.getUint32(700 + WORD * (POINT_FLOATS + 1), true))).toBe(973);
    call("_CTFrameGetVisibleStringRange", 800, frame);
    expect(view.getInt32(804, true)).toBe(23);

    call("_CTFrameDraw", frame, 3);
    expect(drawn).toContain("fillText Hello ,0,0");
    expect(drawn).toContain("translate 0,988");

    drawn.length = 0;
    const line = Number(await call("_CTLineCreateWithAttributedString", 9));
    const bounds = call("_CTLineGetTypographicBounds", line, 900, 904, 908);
    expect(bounds).toBe(doubleBits(230));
    expect(floatFromBits(view.getUint32(900, true))).toBeCloseTo(9.24);
    call("_CTLineDraw", line, 3);
    expect(drawn).toContain("translate 5,7");
    expect(state.x).toBe(235);
  });
  it("answers font queries with owned strings", () => {
    const { fake } = platform(attributed, [0, 0, 1, 1]);
    const text = coreText(fake);
    const font = Number(text.imports._CTFontCreateWithName?.(args(5, floatBits(20))));
    expect(font).toBeTruthy();
    expect(text.imports._CTFontGetSize?.(args(font))).toBe(floatBits(20));
    expect(text.imports._CTFontGetUnitsPerEm?.(args(font))).toBe(2048);
    expect(text.imports._CTFontCopyPostScriptName?.(args(font))).toBe(1);
    expect(text.imports._CTFontGetSize?.(args(0))).toBe(0);
  });
});
