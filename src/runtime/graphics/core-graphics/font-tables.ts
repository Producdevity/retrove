/** TrueType/OpenType table parsing needed to turn CGGlyph IDs back into characters. */
const Directory = { TableCount: 4, Records: 12, RecordBytes: 16, Offset: 8, Length: 12 } as const;
const Cmap = { Count: 2, Records: 4, RecordBytes: 8, Encoding: 2, Offset: 4 } as const;
const CMAP_TAG = "cmap";
const TAG_BYTES = 4;
const Format = {
  ByteEncoding: 0,
  SegmentMapping: 4,
  TrimmedTable: 6,
  SegmentedCoverage: 12,
} as const;
const Format4 = { SegCountX2: 6, EndCodes: 14, PadBytes: 2 } as const;
const Format6 = { FirstCode: 6, Count: 8, Glyphs: 10 } as const;
const Format12 = { Groups: 12, First: 16, GroupBytes: 12, End: 4, Glyph: 8 } as const;
const BYTE_ENCODING_GLYPHS = 6;
const BYTE_ENCODING_SIZE = 256;
const MISSING_SEGMENT = 0xffff;
const GLYPH_MASK = 0xffff;
const LAST_CHARACTER = 0x10_ffff;
const U16 = 2;
const Platform = { Unicode: 0, Macintosh: 1, Windows: 3 } as const;
const Encoding = {
  Unicode10: 0,
  Unicode11: 1,
  Unicode2Bmp: 3,
  Unicode2Full: 4,
  MacRoman: 0,
  WindowsBmp: 1,
  WindowsFull: 10,
} as const;
/** Encodings in preference order: full Unicode, BMP Unicode, then Mac Roman. */
const PREFERRED: readonly (readonly [number, number])[] = [
  [Platform.Windows, Encoding.WindowsFull],
  [Platform.Windows, Encoding.WindowsBmp],
  [Platform.Unicode, Encoding.Unicode2Bmp],
  [Platform.Unicode, Encoding.Unicode2Full],
  [Platform.Unicode, Encoding.Unicode11],
  [Platform.Unicode, Encoding.Unicode10],
  [Platform.Macintosh, Encoding.MacRoman],
];

export function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
export function table(data: DataView, tag: string): number | undefined {
  const count = data.getUint16(Directory.TableCount);
  for (let index = 0; index < count; index++) {
    const at = Directory.Records + index * Directory.RecordBytes;
    const name = String.fromCharCode(
      ...Array.from({ length: TAG_BYTES }, (_, i) => data.getUint8(at + i)),
    );
    if (name === tag) return data.getUint32(at + Directory.Offset);
  }
  return undefined;
}
/** The contents of the table with this four-character tag; undefined when the font has none. */
export function tableContents(bytes: Uint8Array, tag: number): Uint8Array | undefined {
  try {
    const data = view(bytes),
      count = data.getUint16(Directory.TableCount);
    for (let index = 0; index < count; index++) {
      const at = Directory.Records + index * Directory.RecordBytes;
      if (data.getUint32(at) !== tag) continue;
      const start = data.getUint32(at + Directory.Offset);
      return bytes.slice(start, start + data.getUint32(at + Directory.Length));
    }
  } catch {
    return undefined;
  }
  return undefined;
}
/** Receives each glyph and character a table pairs. */
type Pair = (glyph: number, code: number) => void;
function segmentMapping(data: DataView, at: number, pair: Pair): void {
  const segments = data.getUint16(at + Format4.SegCountX2) / U16;
  const ends = at + Format4.EndCodes,
    starts = ends + segments * U16 + Format4.PadBytes,
    deltas = starts + segments * U16,
    ranges = deltas + segments * U16;
  // Segments are sorted, so the ones of a damaged font that overlap are cut short.
  let next = 0;
  for (let segment = 0; segment < segments; segment++) {
    const end = data.getUint16(ends + segment * U16),
      start = data.getUint16(starts + segment * U16),
      delta = data.getUint16(deltas + segment * U16),
      rangeAt = ranges + segment * U16,
      range = data.getUint16(rangeAt);
    if (start === MISSING_SEGMENT) continue;
    const first = Math.max(start, next);
    next = Math.max(next, end + 1);
    for (let code = first; code <= end; code++) {
      if (!range) {
        pair((code + delta) & GLYPH_MASK, code);
        continue;
      }
      const glyphAt = rangeAt + range + (code - start) * U16;
      if (glyphAt + U16 > data.byteLength) break;
      const glyph = data.getUint16(glyphAt);
      if (glyph) pair((glyph + delta) & GLYPH_MASK, code);
    }
  }
}
function subtable(data: DataView, at: number, pair: Pair): void {
  switch (data.getUint16(at)) {
    case Format.ByteEncoding:
      for (let code = 0; code < BYTE_ENCODING_SIZE; code++)
        pair(data.getUint8(at + BYTE_ENCODING_GLYPHS + code), code);
      break;
    case Format.SegmentMapping:
      segmentMapping(data, at, pair);
      break;
    case Format.TrimmedTable: {
      const first = data.getUint16(at + Format6.FirstCode),
        count = data.getUint16(at + Format6.Count);
      for (let index = 0; index < count; index++)
        pair(data.getUint16(at + Format6.Glyphs + index * U16), first + index);
      break;
    }
    case Format.SegmentedCoverage: {
      const groups = data.getUint32(at + Format12.Groups);
      let next = 0;
      for (let index = 0; index < groups; index++) {
        const group = at + Format12.First + index * Format12.GroupBytes;
        const start = data.getUint32(group),
          end = Math.min(data.getUint32(group + Format12.End), LAST_CHARACTER),
          glyph = data.getUint32(group + Format12.Glyph);
        for (let code = Math.max(start, next); code <= end; code++)
          pair(glyph + code - start, code);
        next = Math.max(next, end + 1);
      }
      break;
    }
  }
}

export interface CharacterMap {
  readonly platform: number;
  readonly encoding: number;
  /** Passes on every glyph and character the table pairs. */
  readonly each: (pair: Pair) => void;
}
/** The tables of the cmap in the file's order, or throws on a bad font. */
export function characterMaps(bytes: Uint8Array): CharacterMap[] {
  const data = view(bytes),
    cmap = table(data, CMAP_TAG);
  if (cmap === undefined) throw new Error("Font has no cmap table.");
  const count = data.getUint16(cmap + Cmap.Count);
  return Array.from({ length: count }, (_, index) => {
    const at = cmap + Cmap.Records + index * Cmap.RecordBytes,
      offset = cmap + data.getUint32(at + Cmap.Offset);
    return {
      platform: data.getUint16(at),
      encoding: data.getUint16(at + Cmap.Encoding),
      each: (pair) => subtable(data, offset, pair),
    };
  });
}
/** Passes on every glyph and character the cmap pairs, the preferred encoding first. */
function eachPair(bytes: Uint8Array, pair: Pair): void {
  const maps = characterMaps(bytes);
  for (const [platform, encoding] of PREFERRED)
    for (const map of maps)
      if (map.platform === platform && map.encoding === encoding) map.each(pair);
}

/** Maps each glyph ID to the lowest character code that selects it, or throws on a bad font. */
export function glyphCharacters(bytes: Uint8Array): Map<number, number> {
  const map = new Map<number, number>();
  eachPair(bytes, (glyph, code) => {
    if (glyph && !map.has(glyph)) map.set(glyph, code);
  });
  return map;
}
/** Maps each character code to its glyph ID, or throws on a bad font. */
export function characterGlyphs(bytes: Uint8Array): Map<number, number> {
  const map = new Map<number, number>();
  eachPair(bytes, (glyph, code) => {
    if (glyph && !map.has(code)) map.set(code, glyph);
  });
  return map;
}
