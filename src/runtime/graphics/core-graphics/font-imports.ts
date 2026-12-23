import { floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import type { Face } from "../core-text/faces";
import { faceAdvances, faceBoxes, type TextMeasurer } from "../fonts/measure";
import { fontMetrics, type FontMetrics } from "./font-metrics";
import { tableContents } from "./font-tables";
import { readGlyphs } from "./glyph-show";

export interface FontImportsHost {
  /** The face of a CGFont, undefined for other pointers. */
  face(font: number): Face | undefined;
  readonly measure: TextMeasurer;
  readBytes(pointer: number, length: number): Uint8Array;
  write(address: number, bytes: Uint8Array): void;
  storeFloats(destination: number, values: readonly number[]): number;
  /** An owned CFString (+1), or 0 when strings cannot be built. */
  createString(text: string): number;
  /** An owned CFData (+1). */
  createData(bytes: Uint8Array): number;
}
type FaceMetrics = Omit<FontMetrics, "italicAngle" | "glyphCount">;
const Metric = { Font: 0 } as const;
const Struct = { Destination: 0, Font: 1 } as const;
const List = { Font: 0, Glyphs: 1, Count: 2, Output: 3 } as const;

/** The metrics of a face in its own units; undefined for a font file that cannot be read. */
function faceMetrics(face: Face): FaceMetrics | undefined {
  if (face.bytes) return fontMetrics(face.bytes);
  const units = (share: number) => Math.round(share * face.unitsPerEm);
  const [x, y, width, height] = face.box;
  return {
    unitsPerEm: face.unitsPerEm,
    ascent: units(face.ascent),
    descent: -units(face.descent),
    leading: units(face.leading),
    capHeight: units(face.capHeight),
    xHeight: units(face.xHeight),
    box: [units(x), units(y), units(width), units(height)],
  };
}
/** The file of a CGFont; the system's own faces have none here, which only a crash can tell. */
export function fontFile(face: Face, wanted: string): Uint8Array {
  if (!face.bytes)
    throw new Error(`${wanted} needs the font file of ${face.postScript}, which is not available.`);
  return face.bytes;
}

/** CGFont metrics, glyph measures, names and tables. */
export function fontImports(host: FontImportsHost): Imports {
  const integer =
    (read: (value: FaceMetrics) => number) =>
    (a: GuestArguments): number => {
      const face = host.face(a(Metric.Font)),
        value = face && faceMetrics(face);
      return value ? read(value) : 0;
    };
  const filed =
    (wanted: string, read: (value: FontMetrics) => number) =>
    (a: GuestArguments): number => {
      const face = host.face(a(Metric.Font)),
        value = face && fontMetrics(fontFile(face, wanted));
      return value ? read(value) : 0;
    };
  const name = (read: (face: Face) => string) => (a: GuestArguments) => {
    const face = host.face(a(Metric.Font)),
      text = face && read(face);
    return text ? host.createString(text) : 0;
  };
  return {
    _CGFontGetUnitsPerEm: integer((value) => value.unitsPerEm),
    _CGFontGetAscent: integer((value) => value.ascent),
    _CGFontGetDescent: integer((value) => value.descent),
    _CGFontGetLeading: integer((value) => value.leading),
    _CGFontGetCapHeight: integer((value) => value.capHeight),
    _CGFontGetXHeight: integer((value) => value.xHeight),
    _CGFontGetNumberOfGlyphs: filed("CGFontGetNumberOfGlyphs", (value) => value.glyphCount),
    _CGFontGetItalicAngle: (a) =>
      floatBits(filed("CGFontGetItalicAngle", (value) => value.italicAngle)(a)),
    _CGFontGetFontBBox: (a) => {
      const face = host.face(a(Struct.Font));
      return host.storeFloats(
        a(Struct.Destination),
        (face && faceMetrics(face)?.box) ?? [0, 0, 0, 0],
      );
    },
    _CGFontGetGlyphAdvances: (a) => {
      const face = host.face(a(List.Font));
      const advances =
        face && faceAdvances(face, readGlyphs(host, a(List.Glyphs), a(List.Count)), host.measure);
      if (!face || !advances) return 0;
      const out = new DataView(new ArrayBuffer(advances.length * WORD_BYTES));
      advances.forEach((value, index) =>
        out.setInt32(index * WORD_BYTES, Math.round(value * face.unitsPerEm), true),
      );
      host.write(a(List.Output), new Uint8Array(out.buffer));
      return 1;
    },
    _CGFontGetGlyphBBoxes: (a) => {
      const face = host.face(a(List.Font));
      const boxes =
        face && faceBoxes(face, readGlyphs(host, a(List.Glyphs), a(List.Count)), host.measure);
      if (!face || !boxes) return 0;
      host.storeFloats(
        a(List.Output),
        boxes.flat().map((value) => Math.round(value * face.unitsPerEm)),
      );
      return 1;
    },
    _CGFontCopyPostScriptName: name((face) => face.postScript),
    _CGFontCopyFullName: name((face) => face.fullName),
    _CGFontCopyTableForTag: (a) => {
      const face = host.face(a(Metric.Font));
      const bytes = face && tableContents(fontFile(face, "CGFontCopyTableForTag"), a(1));
      return bytes ? host.createData(bytes) : 0;
    },
  };
}
