import type { AffineTransform } from "../../core-graphics/affine";
import type { Segment } from "../../core-graphics/paths";
import type { PdfDocument } from "../file/document";
import type { Fields } from "../file/objects";
import { fieldsOf, numberItems, numberValue, type PdfStream } from "../file/objects";
import { CharacterMap } from "./cmap";
import { baseFontName, readEncoding, type Encoding } from "./encoding";
import { embeddedFont, type FontProgram } from "./program";

/** One character of a string shown on a page. */
export interface ShownGlyph {
  /** The advance as a share of the text size; undefined when only the drawn font knows it. */
  readonly advance: number | undefined;
  /** Word spacing applies to the one-byte code 32. */
  readonly space: boolean;
  /** Where the glyph's origin is from the pen, in shares of the text size, for vertical text. */
  readonly origin: readonly [number, number];
  readonly outline?: readonly Segment[] | undefined;
  /** The text to draw with a font of the system when the document has no outlines. */
  readonly text?: string | undefined;
  readonly procedure?: PdfStream | undefined;
}
export interface FontLook {
  readonly name: string;
  readonly serif: boolean;
  readonly fixed: boolean;
  readonly italic: boolean;
  readonly bold: boolean;
}
export interface PdfFont {
  readonly vertical: boolean;
  readonly look: FontLook;
  /** The glyph space of a Type 3 font, whose glyphs are small drawings. */
  readonly drawings?: { readonly matrix: AffineTransform; readonly resources: Fields | undefined };
  glyphs(bytes: Uint8Array): ShownGlyph[];
}
const MILLI = 1000;
const BYTE_BITS = 8;
const MAX_IDENTIFIER = 0xffff;
/** Where the values of a /W range start. */
const RANGE_VALUES = 2;
const SPACE = 0x20;
const HALF = 0.5;
const Flag = { Fixed: 1, Serif: 2, Symbolic: 4, Italic: 64, ForceBold: 0x4_0000 } as const;
const BOLD_WEIGHT = 600;
const NO_ORIGIN = [0, 0] as const;
const DEFAULT_RISE = 880;
const DEFAULT_VERTICAL = -1000;
const VERTICAL_FIELDS = 3;

function look(name: string, descriptor: Fields | undefined): FontLook {
  const flags = descriptor?.number("Flags") ?? 0;
  return {
    name,
    serif:
      Boolean(flags & Flag.Serif) || /times|serif|roman|georgia|garamond|palatino/iu.test(name),
    fixed: Boolean(flags & Flag.Fixed) || /courier|mono|consol|menlo/iu.test(name),
    italic: Boolean(flags & Flag.Italic) || /italic|oblique/iu.test(name),
    bold:
      Boolean(flags & Flag.ForceBold) ||
      /bold|black|heavy/iu.test(name) ||
      (descriptor?.number("FontWeight") ?? 0) >= BOLD_WEIGHT,
  };
}

/** Finds the glyph of a one-byte code the way the kind of font file asks for. */
function simpleGlyph(
  { font, trueType }: FontProgram,
  encoding: Encoding,
  symbolic: boolean,
  code: number,
): number {
  const { name, character } = encoding.meaning(code);
  const meant = () =>
    (name === undefined ? 0 : font.named(name)) ||
    (character === undefined ? 0 : font.character(character));
  if (trueType && symbolic && !encoding.explicit(code)) return font.encoded(code) || meant();
  if (trueType) return (character && font.character(character)) || meant() || font.encoded(code);
  return encoding.explicit(code) ? meant() || font.encoded(code) : font.encoded(code) || meant();
}

function simpleFont(document: PdfDocument, fields: Fields): PdfFont {
  const name = baseFontName(fields),
    descriptor = fields.fields("FontDescriptor"),
    encoding = readEncoding(fields, name),
    program = embeddedFont(document, descriptor),
    toText = CharacterMap.read(document, fields.get("ToUnicode")),
    first = fields.number("FirstChar") ?? 0,
    widths = fields.array("Widths")?.map(numberValue),
    missing = descriptor?.number("MissingWidth"),
    symbolic = Boolean((descriptor?.number("Flags") ?? 0) & Flag.Symbolic);
  const known = new Map<number, ShownGlyph>();
  const read = (code: number): ShownGlyph => {
    const width = widths ? (widths[code - first] ?? missing ?? 0) : undefined;
    const { character } = encoding.meaning(code);
    return {
      advance: width === undefined ? undefined : width / MILLI,
      space: code === SPACE,
      origin: NO_ORIGIN,
      ...(program
        ? { outline: program.font.outline(simpleGlyph(program, encoding, symbolic, code)) }
        : {
            text:
              toText?.text(code) ??
              (character === undefined ? undefined : String.fromCodePoint(character)),
          }),
    };
  };
  return {
    vertical: false,
    look: look(name, descriptor),
    glyphs: (bytes) =>
      Array.from(bytes, (code) => {
        let glyph = known.get(code);
        if (!glyph) known.set(code, (glyph = read(code)));
        return glyph;
      }),
  };
}

function drawnFont(document: PdfDocument, fields: Fields): PdfFont {
  const encoding = readEncoding(fields, ""),
    procedures = fields.fields("CharProcs"),
    first = fields.number("FirstChar") ?? 0,
    widths = fields.array("Widths")?.map(numberValue),
    [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = fields.numbers("FontMatrix") ?? [];
  return {
    vertical: false,
    look: look("", undefined),
    drawings: {
      matrix: [a, b, c, d, e, f],
      resources: fieldsOf(document, fields.get("Resources")),
    },
    glyphs: (bytes) =>
      Array.from(bytes, (code) => ({
        advance: (widths?.[code - first] ?? 0) * a,
        space: code === SPACE,
        origin: NO_ORIGIN,
        procedure: procedures?.stream(encoding.meaning(code).name ?? ""),
      })),
  };
}

type Metrics = ReadonlyMap<number, readonly number[]>;
/** Reads /W or /W2: `first [values]` or `first last values`, `size` values for each identifier. */
function identifierMetrics(
  document: PdfDocument,
  fields: Fields,
  key: string,
  size: number,
): Metrics {
  const metrics = new Map<number, readonly number[]>(),
    items = fields.array(key) ?? [];
  for (let at = 0; at + 1 < items.length;) {
    const first = numberValue(items[at]) ?? 0,
      next = items[at + 1];
    const list = next && numberItems(document, next);
    if (list) {
      for (let index = 0; index * size < list.length; index++)
        metrics.set(first + index, list.slice(index * size, (index + 1) * size));
      at += RANGE_VALUES;
      continue;
    }
    const last = Math.min(numberValue(next) ?? first, first + MAX_IDENTIFIER),
      values = items
        .slice(at + RANGE_VALUES, at + RANGE_VALUES + size)
        .map((item) => numberValue(item) ?? 0);
    for (let identifier = first; identifier <= last; identifier++) metrics.set(identifier, values);
    at += RANGE_VALUES + size;
  }
  return metrics;
}

function compositeFont(document: PdfDocument, fields: Fields): PdfFont {
  const inner = fieldsOf(document, fields.array("DescendantFonts")?.[0]) ?? fields,
    descriptor = inner.fields("FontDescriptor"),
    program = embeddedFont(document, descriptor),
    encoding = CharacterMap.read(document, fields.get("Encoding")) ?? CharacterMap.identity(false),
    toText = CharacterMap.read(document, fields.get("ToUnicode")),
    widths = identifierMetrics(document, inner, "W", 1),
    ordinary = inner.number("DW") ?? MILLI,
    verticals = identifierMetrics(document, inner, "W2", VERTICAL_FIELDS),
    [rise = DEFAULT_RISE, down = DEFAULT_VERTICAL] = inner.numbers("DW2") ?? [];
  const map = inner.stream("CIDToGIDMap"),
    glyphMap = map && document.data(map)?.bytes;
  /** Predefined maps named after Unicode have it as their codes. */
  const unicode = /^Uni/u.test(fields.name("Encoding") ?? "");
  const glyphOf = (identifier: number) =>
    glyphMap
      ? ((glyphMap[identifier + identifier] ?? 0) << BYTE_BITS) |
        (glyphMap[identifier + identifier + 1] ?? 0)
      : (program?.font.identified(identifier) ?? 0);
  const text = (code: number) =>
    toText?.text(code) ?? (unicode ? String.fromCharCode(code) : undefined);
  const known = new Map<number, ShownGlyph>();
  const read = (code: number, length: number): ShownGlyph => {
    const identifier = encoding.identifier(code),
      width = widths.get(identifier)?.[0] ?? ordinary;
    const [drop = down, x = width * HALF, y = rise] = verticals.get(identifier) ?? [];
    return {
      advance: (encoding.vertical ? drop : width) / MILLI,
      space: length === 1 && code === SPACE,
      origin: encoding.vertical ? [x / MILLI, y / MILLI] : NO_ORIGIN,
      ...(program ? { outline: program.font.outline(glyphOf(identifier)) } : { text: text(code) }),
    };
  };
  return {
    vertical: encoding.vertical,
    look: look(baseFontName(inner), descriptor),
    glyphs: (bytes) =>
      Array.from(encoding.codes(bytes), ({ code, length }) => {
        let glyph = known.get(code);
        if (!glyph) known.set(code, (glyph = read(code, length)));
        return glyph;
      }),
  };
}

export function readFont(document: PdfDocument, fields: Fields): PdfFont {
  switch (fields.name("Subtype")) {
    case "Type0":
      return compositeFont(document, fields);
    case "Type3":
      return drawnFont(document, fields);
    default:
      return simpleFont(document, fields);
  }
}
