import { floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import { fontMetrics, fontName, glyphAdvances, glyphBoxes, type FontMetrics } from "./font-metrics";

export interface FontImportsHost {
  /** The TrueType bytes behind a CGFont, undefined for other pointers. */
  fontBytes(font: number): Uint8Array | undefined;
  readBytes(pointer: number, length: number): Uint8Array;
  write(address: number, bytes: Uint8Array): void;
  storeFloats(destination: number, values: readonly number[]): number;
  /** An owned CFString (+1), or 0 when strings cannot be built. */
  createString(text: string): number;
}
const GLYPH_BYTES = 2;
const Metric = { Font: 0 } as const;
const Struct = { Destination: 0, Font: 1 } as const;
const List = { Font: 0, Glyphs: 1, Count: 2, Output: 3 } as const;

/** CGFont metrics read from the TrueType tables of the font the guest created. */
export function fontImports(host: FontImportsHost): Imports {
  const metrics = (font: number): FontMetrics | undefined => {
    const bytes = host.fontBytes(font);
    return bytes && fontMetrics(bytes);
  };
  const integer =
    (read: (value: FontMetrics) => number) =>
    (a: GuestArguments): number => {
      const value = metrics(a(Metric.Font));
      return value ? read(value) : 0;
    };
  const glyphs = (a: GuestArguments): number[] => {
    const count = Math.max(0, a(List.Count) | 0);
    const bytes = host.readBytes(a(List.Glyphs), count * GLYPH_BYTES);
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return Array.from({ length: count }, (_, index) => data.getUint16(index * GLYPH_BYTES, true));
  };
  const name = (kind: "postScript" | "full") => (a: GuestArguments) => {
    const bytes = host.fontBytes(a(Metric.Font));
    const text = bytes && fontName(bytes, kind);
    return text === undefined ? 0 : host.createString(text);
  };
  return {
    _CGFontGetUnitsPerEm: integer((value) => value.unitsPerEm),
    _CGFontGetAscent: integer((value) => value.ascent),
    _CGFontGetDescent: integer((value) => value.descent),
    _CGFontGetLeading: integer((value) => value.leading),
    _CGFontGetCapHeight: integer((value) => value.capHeight),
    _CGFontGetXHeight: integer((value) => value.xHeight),
    _CGFontGetNumberOfGlyphs: integer((value) => value.glyphCount),
    _CGFontGetItalicAngle: (a) => floatBits(metrics(a(Metric.Font))?.italicAngle ?? 0),
    _CGFontGetFontBBox: (a) =>
      host.storeFloats(a(Struct.Destination), metrics(a(Struct.Font))?.box ?? [0, 0, 0, 0]),
    _CGFontGetGlyphAdvances: (a) => {
      const bytes = host.fontBytes(a(List.Font));
      const advances = bytes && glyphAdvances(bytes, glyphs(a));
      if (!advances) return 0;
      const out = new DataView(new ArrayBuffer(advances.length * WORD_BYTES));
      advances.forEach((value, index) => out.setInt32(index * WORD_BYTES, value, true));
      host.write(a(List.Output), new Uint8Array(out.buffer));
      return 1;
    },
    _CGFontGetGlyphBBoxes: (a) => {
      const bytes = host.fontBytes(a(List.Font));
      const boxes = bytes && glyphBoxes(bytes, glyphs(a));
      if (!boxes) return 0;
      host.storeFloats(a(List.Output), boxes.flat());
      return 1;
    },
    _CGFontCopyPostScriptName: name("postScript"),
    _CGFontCopyFullName: name("full"),
  };
}
