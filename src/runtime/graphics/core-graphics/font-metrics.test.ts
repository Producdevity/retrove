import { describe, expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import { fontMetrics, fontName, glyphAdvances, glyphBoxes } from "./font-metrics";
import { fontImports } from "./font-imports";
import { installedFace } from "../core-text/faces";
import { quartzKit } from "./quartz-test-kit";

const DIRECTORY = 12;
const RECORD = 16;

/** A TrueType font with three glyphs: empty .notdef-like glyph 0, a box glyph 1 and glyph 2. */
function font(): Uint8Array {
  const tables = new Map<string, Uint8Array>();
  const make = (tag: string, size: number, fill: (data: DataView) => void) => {
    const bytes = new Uint8Array(size);
    fill(new DataView(bytes.buffer));
    tables.set(tag, bytes);
  };
  make("head", 54, (d) => {
    d.setUint16(18, 1000);
    [-50, -200, 900, 800].forEach((value, index) => d.setInt16(36 + index * 2, value));
    d.setInt16(50, 0);
  });
  make("hhea", 36, (d) => {
    d.setInt16(4, 750);
    d.setInt16(6, -250);
    d.setInt16(8, 90);
    d.setUint16(34, 2);
  });
  make("maxp", 6, (d) => d.setUint16(4, 3));
  make("hmtx", 8, (d) => {
    d.setUint16(0, 500);
    d.setUint16(4, 600);
  });
  make("post", 8, (d) => d.setInt32(4, -12 * 0x10000));
  make("OS/2", 90, (d) => {
    d.setUint16(0, 2);
    d.setInt16(86, 480);
    d.setInt16(88, 700);
  });
  make("loca", 8, (d) => {
    [0, 0, 10, 20].forEach((value, index) => d.setUint16(index * 2, value / 2));
  });
  make("glyf", 20, (d) => {
    [10, 20, 110, 220].forEach((value, index) => d.setInt16(2 + index * 2, value));
    [-5, -6, 7, 8].forEach((value, index) => d.setInt16(12 + index * 2, value));
  });
  const name = new TextEncoder().encode("MacRoman");
  make("name", 6 + 12 * 2 + 40, (d) => {
    d.setUint16(2, 2);
    d.setUint16(4, 6 + 24);
    const write = (index: number, id: number, platform: number, offset: number, length: number) => {
      d.setUint16(6 + index * 12, platform);
      d.setUint16(6 + index * 12 + 6, id);
      d.setUint16(6 + index * 12 + 8, length);
      d.setUint16(6 + index * 12 + 10, offset);
    };
    write(0, 6, 1, 0, name.length);
    write(1, 4, 3, 8, 14);
    name.forEach((byte, index) => d.setUint8(30 + index, byte));
    Array.from("Full Nm").forEach((character, index) =>
      d.setUint16(30 + 8 + index * 2, character.charCodeAt(0)),
    );
  });
  let offset = DIRECTORY + tables.size * RECORD;
  const out = new Uint8Array(offset + [...tables.values()].reduce((sum, t) => sum + t.length, 0));
  const data = new DataView(out.buffer);
  data.setUint16(4, tables.size);
  [...tables].forEach(([tag, bytes], index) => {
    out.set(new TextEncoder().encode(tag), DIRECTORY + index * RECORD);
    data.setUint32(DIRECTORY + index * RECORD + 8, offset);
    data.setUint32(DIRECTORY + index * RECORD + 12, bytes.length);
    out.set(bytes, offset);
    offset += bytes.length;
  });
  return out;
}

describe("TrueType font metrics", () => {
  test("reads the vertical metrics, box, angle and glyph count", () => {
    expect(fontMetrics(font())).toEqual({
      unitsPerEm: 1000,
      ascent: 750,
      descent: -250,
      leading: 90,
      capHeight: 700,
      xHeight: 480,
      box: [-50, -200, 950, 1000],
      italicAngle: -12,
      glyphCount: 3,
    });
    expect(fontMetrics(new Uint8Array(12))).toBeUndefined();
  });

  test("advances repeat the last metric and out-of-range glyphs fail", () => {
    expect(glyphAdvances(font(), [0, 1, 2])).toEqual([500, 600, 600]);
    expect(glyphAdvances(font(), [3])).toBeUndefined();
  });

  test("glyph boxes come from the outlines and empty glyphs are empty", () => {
    expect(glyphBoxes(font(), [0, 1, 2])).toEqual([
      [0, 0, 0, 0],
      [10, 20, 100, 200],
      [-5, -6, 12, 14],
    ]);
  });

  test("names come from the Macintosh or Windows records", () => {
    expect(fontName(font(), "postScript")).toBe("MacRoman");
    expect(fontName(font(), "full")).toBe("Full Nm");
  });
});

describe("CGFont metric imports", () => {
  test("return the metrics through the guest ABI and 0 for other pointers", () => {
    const kit = quartzKit();
    const bytes = font(),
      metrics = fontMetrics(bytes);
    if (!metrics) throw new Error("The font has no metrics");
    const face = installedFace("guest", bytes, metrics);
    const imports = fontImports({
      face: (pointer) => (pointer === 0x40 ? face : undefined),
      measure: { width: () => 0, ink: () => [0, 0, 0, 0] },
      createData: () => 0,
      readBytes: (pointer, length) => kit.cpu.read(pointer, length),
      write: (address, data) => kit.cpu.write(address, data),
      storeFloats: (destination, values) => {
        kit.cpu.write(destination, new Uint8Array(new Float32Array(values).buffer));
        return destination;
      },
      createString: () => 0x99,
    });
    const call = (name: string, ...words: number[]) => imports[name]?.(kit.args(...words));
    expect(call("_CGFontGetUnitsPerEm", 0x40)).toBe(1000);
    expect(call("_CGFontGetDescent", 0x40)).toBe(-250);
    expect(call("_CGFontGetNumberOfGlyphs", 0x40)).toBe(3);
    expect(call("_CGFontGetUnitsPerEm", 0x41)).toBe(0);
    expect(floatFromBits(Number(call("_CGFontGetItalicAngle", 0x40)))).toBe(-12);
    expect(call("_CGFontGetItalicAngle", 0x41)).toBe(floatBits(0));
    const box = kit.words(0, 0, 0, 0);
    call("_CGFontGetFontBBox", box, 0x40);
    expect(Array.from(new Float32Array(kit.cpu.read(box, 16).slice().buffer))).toEqual([
      -50, -200, 950, 1000,
    ]);
    const glyphs = kit.words(1 | (2 << 16));
    const advances = kit.words(0, 0);
    expect(call("_CGFontGetGlyphAdvances", 0x40, glyphs, 2, advances)).toBe(1);
    expect(Array.from(new Int32Array(kit.cpu.read(advances, 8).slice().buffer))).toEqual([
      600, 600,
    ]);
    expect(call("_CGFontGetGlyphAdvances", 0x41, glyphs, 2, advances)).toBe(0);
    expect(call("_CGFontCopyPostScriptName", 0x40)).toBe(0x99);
    expect(call("_CGFontCopyFullName", 0x41)).toBe(0);
  });
});
