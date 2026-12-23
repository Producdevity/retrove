import { tableContents, view } from "../../core-graphics/font-tables";
import { textBytes } from "../file/characters";
import { joined } from "../file/join";

const LOCA_FORMAT = 50;
const GLYPH_COUNT = 4;
const Size = { Header: 12, Record: 16, Tag: 4, Long: 4, Short: 2 } as const;
const RecordField = { Offset: 8, Length: 12 } as const;
const GLYPH_HEADER = 10;
const Part = { Words: 1, Scale: 8, More: 32, TwoScales: 64, Matrix: 128 } as const;
const TRUE_TYPE = 0x0001_0000;
/** The tables a font inside a document needs. */
const KEPT = ["cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "prep"];

const tagNumber = (tag: string) => view(textBytes(tag)).getUint32(0);
/** Tables start at multiples of four bytes. */
const paddedLength = (length: number) => Math.ceil(length / Size.Long) * Size.Long;

/** The glyphs a composite glyph is put together from. */
function components(glyph: Uint8Array): number[] {
  if (glyph.length < GLYPH_HEADER || view(glyph).getInt16(0) >= 0) return [];
  const data = view(glyph),
    found: number[] = [];
  let at = GLYPH_HEADER,
    flags: number = Part.More;
  while (flags & Part.More) {
    flags = data.getUint16(at);
    found.push(data.getUint16(at + Size.Short));
    at += Size.Long + (flags & Part.Words ? Size.Long : Size.Short);
    if (flags & Part.Scale) at += Size.Short;
    else if (flags & Part.TwoScales) at += Size.Long;
    else if (flags & Part.Matrix) at += Size.Long + Size.Long;
  }
  return found;
}
function fontFile(tables: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const start = Size.Header + tables.length * Size.Record;
  const bytes = new Uint8Array(
    tables.reduce((total, [, table]) => total + paddedLength(table.length), start),
  );
  const data = view(bytes);
  data.setUint32(0, TRUE_TYPE);
  data.setUint16(Size.Tag, tables.length);
  let at = start;
  tables.forEach(([tag, table], index) => {
    const record = Size.Header + index * Size.Record;
    data.setUint32(record, tagNumber(tag));
    data.setUint32(record + RecordField.Offset, at);
    data.setUint32(record + RecordField.Length, table.length);
    bytes.set(table, at);
    at += paddedLength(table.length);
  });
  return bytes;
}

/**
 * A TrueType file that keeps its glyph numbers but only the outlines of `used`; undefined for a
 * font of another kind or a damaged one.
 */
export function trueTypeSubset(bytes: Uint8Array, used: Iterable<number>): Uint8Array | undefined {
  try {
    const table = (tag: string) => tableContents(bytes, tagNumber(tag));
    const head = table("head"),
      maxp = table("maxp"),
      loca = table("loca"),
      glyf = table("glyf");
    if (!head || !maxp || !loca || !glyf) return undefined;
    const long = view(head).getUint16(LOCA_FORMAT) !== 0,
      count = view(maxp).getUint16(GLYPH_COUNT),
      places = view(loca);
    const offset = (glyph: number) =>
      long
        ? places.getUint32(glyph * Size.Long)
        : places.getUint16(glyph * Size.Short) * Size.Short;
    const outline = (glyph: number) => glyf.subarray(offset(glyph), offset(glyph + 1));
    const kept = new Set([0, ...used]);
    // A set also visits what is added while it is being walked.
    for (const glyph of kept)
      for (const part of components(outline(glyph))) if (part < count) kept.add(part);
    const outlines: Uint8Array[] = [],
      newLoca = new Uint8Array((count + 1) * Size.Long);
    let length = 0;
    for (let glyph = 0; glyph < count; glyph++) {
      if (kept.has(glyph)) {
        const source = outline(glyph),
          padded = new Uint8Array(paddedLength(source.length));
        padded.set(source);
        outlines.push(padded);
        length += padded.length;
      }
      view(newLoca).setUint32((glyph + 1) * Size.Long, length);
    }
    const newHead = head.slice();
    view(newHead).setUint16(LOCA_FORMAT, 1);
    const changed = new Map([
      ["head", newHead],
      ["loca", newLoca],
      ["glyf", joined([...outlines, new Uint8Array(0)])],
    ]);
    return fontFile(
      KEPT.flatMap((tag) => {
        const contents = changed.get(tag) ?? table(tag);
        return contents ? [[tag, contents] as const] : [];
      }),
    );
  } catch {
    return undefined;
  }
}
