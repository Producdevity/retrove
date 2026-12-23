import { table, view } from "./font-tables";

export interface FontMetrics {
  readonly unitsPerEm: number;
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
  /** Zero when the font has no OS/2 table recording it. */
  readonly capHeight: number;
  readonly xHeight: number;
  /** x, y, width and height in glyph units. */
  readonly box: readonly [number, number, number, number];
  readonly italicAngle: number;
  readonly glyphCount: number;
}
export type GlyphBox = readonly [number, number, number, number];

const Head = {
  UnitsPerEm: 18,
  MacStyle: 44,
  XMin: 36,
  YMin: 38,
  XMax: 40,
  YMax: 42,
  LocaFormat: 50,
} as const;
const Hhea = { Ascender: 4, Descender: 6, LineGap: 8, MetricCount: 34 } as const;
const Os2 = {
  Version: 0,
  Selection: 62,
  XHeight: 86,
  CapHeight: 88,
  FirstHeightVersion: 2,
} as const;
const Post = { ItalicAngle: 4, FixedPitch: 12 } as const;
const MacStyle = { Bold: 1, Italic: 2 } as const;
const Selection = { Italic: 1, Bold: 32 } as const;
const GLYPH_COUNT = 4;
const FIXED_ONE = 0x10000;
const METRIC_BYTES = 4;
const SHORT_LOCA_SCALE = 2;
const Name = {
  Count: 2,
  Strings: 4,
  Records: 6,
  RecordBytes: 12,
  Platform: 0,
  Id: 6,
  Length: 8,
  Offset: 10,
  Family: 1,
  Full: 4,
  PostScript: 6,
  Windows: 3,
  Macintosh: 1,
} as const;
const U16_BYTES = 2;
const Glyph = { XMin: 2, YMin: 4, XMax: 6, YMax: 8 } as const;

function open(bytes: Uint8Array, tag: string): { data: DataView; at: number } | undefined {
  try {
    const data = view(bytes);
    const at = table(data, tag);
    return at === undefined ? undefined : { data, at };
  } catch {
    return undefined;
  }
}

/** What a font reports when the tables with its metrics are missing or cut short. */
export const NO_METRICS: FontMetrics = {
  unitsPerEm: 0,
  ascent: 0,
  descent: 0,
  leading: 0,
  capHeight: 0,
  xHeight: 0,
  box: [0, 0, 0, 0],
  italicAngle: 0,
  glyphCount: 0,
};

/** The vertical metrics, bounding box and glyph count of a TrueType font; undefined when unreadable. */
export function fontMetrics(bytes: Uint8Array): FontMetrics | undefined {
  const head = open(bytes, "head"),
    hhea = open(bytes, "hhea"),
    maxp = open(bytes, "maxp");
  if (!head || !hhea || !maxp) return undefined;
  try {
    const os2 = open(bytes, "OS/2"),
      post = open(bytes, "post");
    const hasHeights =
      os2 !== undefined && os2.data.getUint16(os2.at + Os2.Version) >= Os2.FirstHeightVersion;
    const { data: h, at } = head;
    const [x, y, right, top] = [Head.XMin, Head.YMin, Head.XMax, Head.YMax].map((offset) =>
      h.getInt16(at + offset),
    );
    return {
      unitsPerEm: h.getUint16(at + Head.UnitsPerEm),
      ascent: hhea.data.getInt16(hhea.at + Hhea.Ascender),
      descent: hhea.data.getInt16(hhea.at + Hhea.Descender),
      leading: hhea.data.getInt16(hhea.at + Hhea.LineGap),
      capHeight: hasHeights ? os2.data.getInt16(os2.at + Os2.CapHeight) : 0,
      xHeight: hasHeights ? os2.data.getInt16(os2.at + Os2.XHeight) : 0,
      box: [x ?? 0, y ?? 0, (right ?? 0) - (x ?? 0), (top ?? 0) - (y ?? 0)],
      italicAngle: post ? post.data.getInt32(post.at + Post.ItalicAngle) / FIXED_ONE : 0,
      glyphCount: maxp.data.getUint16(maxp.at + GLYPH_COUNT),
    };
  } catch {
    return undefined;
  }
}

/** Advance widths in glyph units; undefined when a glyph does not exist. */
export function glyphAdvances(bytes: Uint8Array, glyphs: readonly number[]): number[] | undefined {
  const metrics = fontMetrics(bytes),
    hhea = open(bytes, "hhea"),
    hmtx = open(bytes, "hmtx");
  if (!metrics || !hhea || !hmtx) return undefined;
  try {
    const count = hhea.data.getUint16(hhea.at + Hhea.MetricCount);
    if (!count || glyphs.some((glyph) => glyph >= metrics.glyphCount)) return undefined;
    return glyphs.map((glyph) =>
      hmtx.data.getUint16(hmtx.at + Math.min(glyph, count - 1) * METRIC_BYTES),
    );
  } catch {
    return undefined;
  }
}

/** Bounding boxes in glyph units from the outlines; undefined when a glyph does not exist. */
export function glyphBoxes(bytes: Uint8Array, glyphs: readonly number[]): GlyphBox[] | undefined {
  const metrics = fontMetrics(bytes),
    head = open(bytes, "head"),
    loca = open(bytes, "loca"),
    glyf = open(bytes, "glyf");
  if (!metrics || !head || !loca || !glyf) return undefined;
  try {
    const long = head.data.getInt16(head.at + Head.LocaFormat) !== 0;
    const offset = (glyph: number) =>
      long
        ? loca.data.getUint32(loca.at + glyph * METRIC_BYTES)
        : loca.data.getUint16(loca.at + glyph * U16_BYTES) * SHORT_LOCA_SCALE;
    if (glyphs.some((glyph) => glyph >= metrics.glyphCount)) return undefined;
    return glyphs.map((glyph): GlyphBox => {
      const start = offset(glyph);
      if (start === offset(glyph + 1)) return [0, 0, 0, 0];
      const at = glyf.at + start;
      const x = glyf.data.getInt16(at + Glyph.XMin),
        y = glyf.data.getInt16(at + Glyph.YMin);
      return [
        x,
        y,
        glyf.data.getInt16(at + Glyph.XMax) - x,
        glyf.data.getInt16(at + Glyph.YMax) - y,
      ];
    });
  } catch {
    return undefined;
  }
}

const NAME_IDS = { family: Name.Family, full: Name.Full, postScript: Name.PostScript } as const;

/** One of the names in the name table, by what it is or by its number; undefined when absent. */
export function fontName(
  bytes: Uint8Array,
  kind: keyof typeof NAME_IDS | number,
): string | undefined {
  const names = open(bytes, "name");
  if (!names) return undefined;
  const wanted = typeof kind === "number" ? kind : NAME_IDS[kind];
  try {
    const { data, at } = names;
    const count = data.getUint16(at + Name.Count),
      strings = at + data.getUint16(at + Name.Strings);
    for (let index = 0; index < count; index++) {
      const record = at + Name.Records + index * Name.RecordBytes;
      if (data.getUint16(record + Name.Id) !== wanted) continue;
      const platform = data.getUint16(record + Name.Platform);
      const length = data.getUint16(record + Name.Length),
        from = strings + data.getUint16(record + Name.Offset);
      if (from + length > data.byteLength) continue;
      const raw = new Uint8Array(data.buffer, data.byteOffset + from, length);
      if (platform === Name.Windows) return new TextDecoder("utf-16be").decode(raw);
      if (platform === Name.Macintosh) return new TextDecoder("macintosh").decode(raw);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export interface FontStyle {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly monoSpace: boolean;
}
/** The style flags of the OS/2, head and post tables. */
export function fontStyle(bytes: Uint8Array): FontStyle {
  const head = open(bytes, "head"),
    os2 = open(bytes, "OS/2"),
    post = open(bytes, "post");
  try {
    const mac = head?.data.getUint16(head.at + Head.MacStyle) ?? 0,
      selection = os2?.data.getUint16(os2.at + Os2.Selection) ?? 0;
    return {
      bold: Boolean(mac & MacStyle.Bold || selection & Selection.Bold),
      italic: Boolean(mac & MacStyle.Italic || selection & Selection.Italic),
      monoSpace: Boolean(post?.data.getUint32(post.at + Post.FixedPitch)),
    };
  } catch {
    return { bold: false, italic: false, monoSpace: false };
  }
}
