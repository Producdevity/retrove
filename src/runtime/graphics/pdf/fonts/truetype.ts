import { characterMaps, table, view } from "../../core-graphics/font-tables";
import { fontMetrics } from "../../core-graphics/font-metrics";
import type { Point, Segment } from "../../core-graphics/paths";
import { MACINTOSH_GLYPHS } from "../../fonts/glyph-names";
import { remembered, type OutlineFont } from "./outlines";

const Head = { LocaFormat: 50 } as const;
const Glyph = { Header: 10, Short: 2, Word: 4 } as const;
const Point_ = { OnCurve: 1, ShortX: 2, ShortY: 4, Repeat: 8, SameX: 16, SameY: 32 } as const;
const Part = {
  Words: 1,
  Offsets: 2,
  Scale: 8,
  More: 32,
  TwoScales: 64,
  Matrix: 128,
} as const;
const FIXED_2_14 = 0x4000;
const MAX_NESTING = 8;
/** The most glyphs one glyph may be made of, directly and indirectly. */
const MAX_PARTS = 256;
const HALF = 0.5;
const Post = { Format: 0, Names: 32, Version2: 0x0002_0000 } as const;
const Platform = { Macintosh: 1, Windows: 3 } as const;
/** Where fonts of symbols may keep their codes. */
const SYMBOL_PAGES = ["\uF000", "\uF100", "\uF200"].map((page) => page.charCodeAt(0));
interface Contour {
  readonly at: Point;
  readonly on: boolean;
}
type Matrix = readonly [number, number, number, number, number, number];

const middle = (first: Point, second: Point): Point => [
  (first[0] + second[0]) * HALF,
  (first[1] + second[1]) * HALF,
];
/** Turns the points of one closed contour into quadratic curves. */
function contourSegments(points: readonly Contour[]): Segment[] {
  const first = points[0],
    last = points.at(-1);
  if (!first || !last) return [];
  const start = first.on ? first.at : last.on ? last.at : middle(first.at, last.at);
  const segments: Segment[] = [{ op: "move", to: start }];
  let control: Point | undefined;
  for (const { at, on } of first.on ? points.slice(1) : points) {
    if (control) {
      segments.push({ op: "quad", control, to: on ? at : middle(control, at) });
      control = on ? undefined : at;
    } else if (on) segments.push({ op: "line", to: at });
    else control = at;
  }
  if (control) segments.push({ op: "quad", control, to: start });
  segments.push({ op: "close" });
  return segments;
}

class GlyphReader {
  private parts = 0;
  constructor(
    private readonly data: DataView,
    private readonly glyf: number,
    private readonly loca: number,
    private readonly long: boolean,
    private readonly count: number,
  ) {}
  private offset(glyph: number): number {
    return this.long
      ? this.data.getUint32(this.loca + glyph * Glyph.Word)
      : this.data.getUint16(this.loca + glyph * Glyph.Short) * Glyph.Short;
  }
  contours(glyph: number, depth = 0): Contour[][] {
    if (!depth) this.parts = 0;
    if (glyph >= this.count || depth > MAX_NESTING || ++this.parts > MAX_PARTS) return [];
    const start = this.offset(glyph);
    if (start >= this.offset(glyph + 1)) return [];
    const at = this.glyf + start,
      contours = this.data.getInt16(at);
    return contours >= 0
      ? this.simple(at + Glyph.Header, contours)
      : this.composite(at + Glyph.Header, depth);
  }
  private simple(start: number, count: number): Contour[][] {
    const { data } = this;
    const ends = Array.from({ length: count }, (_, index) =>
      data.getUint16(start + index * Glyph.Short),
    );
    if (ends.some((end, index) => index && end <= (ends[index - 1] ?? 0))) return [];
    const points = (ends.at(-1) ?? -1) + 1;
    let at = start + count * Glyph.Short;
    at += Glyph.Short + data.getUint16(at);
    const flags: number[] = [];
    while (flags.length < points) {
      const flag = data.getUint8(at++);
      flags.push(flag);
      if (flag & Point_.Repeat)
        for (let left = data.getUint8(at++); left > 0; left--) flags.push(flag);
    }
    const coordinates = (short: number, same: number): number[] => {
      let value = 0;
      return flags.slice(0, points).map((flag) => {
        if (flag & short) {
          const delta = data.getUint8(at++);
          value += flag & same ? delta : -delta;
        } else if (!(flag & same)) {
          value += data.getInt16(at);
          at += Glyph.Short;
        }
        return value;
      });
    };
    const xs = coordinates(Point_.ShortX, Point_.SameX),
      ys = coordinates(Point_.ShortY, Point_.SameY);
    return ends.map((end, index) =>
      xs.slice(index ? (ends[index - 1] ?? 0) + 1 : 0, end + 1).map((x, offset): Contour => {
        const point = (index ? (ends[index - 1] ?? 0) + 1 : 0) + offset;
        return { at: [x, ys[point] ?? 0], on: Boolean((flags[point] ?? 0) & Point_.OnCurve) };
      }),
    );
  }
  private composite(start: number, depth: number): Contour[][] {
    const { data } = this,
      contours: Contour[][] = [];
    let at = start,
      flags: number = Part.More;
    for (let part = 0; flags & Part.More && part < MAX_PARTS; part++) {
      flags = data.getUint16(at);
      const glyph = data.getUint16(at + Glyph.Short);
      at += Glyph.Word;
      const wide = Boolean(flags & Part.Words);
      let x = wide ? data.getInt16(at) : data.getInt8(at),
        y = wide ? data.getInt16(at + Glyph.Short) : data.getInt8(at + 1);
      at += wide ? Glyph.Word : Glyph.Short;
      if (!(flags & Part.Offsets)) x = y = 0;
      const ratio = () => {
        const value = data.getInt16(at) / FIXED_2_14;
        at += Glyph.Short;
        return value;
      };
      let matrix: Matrix = [1, 0, 0, 1, x, y];
      if (flags & Part.Scale) {
        const scale = ratio();
        matrix = [scale, 0, 0, scale, x, y];
      } else if (flags & Part.TwoScales) matrix = [ratio(), 0, 0, ratio(), x, y];
      else if (flags & Part.Matrix) matrix = [ratio(), ratio(), ratio(), ratio(), x, y];
      const [a, b, c, d, e, f] = matrix;
      for (const contour of this.contours(glyph, depth + 1))
        contours.push(
          contour.map(({ at: [px, py], on }) => ({
            at: [a * px + c * py + e, b * px + d * py + f],
            on,
          })),
        );
    }
    return contours;
  }
}

/** The glyph names of the `post` table, in glyph order; undefined when it has none. */
export function postNames(bytes: Uint8Array): readonly string[] | undefined {
  try {
    const data = view(bytes),
      post = table(data, "post");
    if (post === undefined) return undefined;
    const format = data.getUint32(post + Post.Format);
    if (format === Post.Version2 >> 1) return MACINTOSH_GLYPHS;
    if (format !== Post.Version2) return undefined;
    const count = data.getUint16(post + Post.Names),
      indices = Array.from({ length: count }, (_, index) =>
        data.getUint16(post + Post.Names + (index + 1) * Glyph.Short),
      ),
      extra: string[] = [];
    const wanted = Math.max(-1, ...indices) - MACINTOSH_GLYPHS.length;
    for (let at = post + Post.Names + (count + 1) * Glyph.Short; extra.length <= wanted;) {
      const length = data.getUint8(at);
      extra.push(
        String.fromCharCode(...Array.from({ length }, (_, index) => data.getUint8(at + 1 + index))),
      );
      at += length + 1;
    }
    return indices.map(
      (index) => MACINTOSH_GLYPHS[index] ?? extra[index - MACINTOSH_GLYPHS.length] ?? "",
    );
  } catch {
    return undefined;
  }
}

type CodeMaps = ReadonlyMap<string, ReadonlyMap<number, number>>;
function readMaps(bytes: Uint8Array): CodeMaps {
  const maps = new Map<string, Map<number, number>>();
  try {
    for (const { platform, encoding, each } of characterMaps(bytes)) {
      const map = new Map<number, number>();
      each((glyph, code) => {
        if (glyph && !map.has(code)) map.set(code, glyph);
      });
      maps.set(`${platform}.${encoding}`, map);
    }
  } catch {
    return maps;
  }
  return maps;
}
const key = (platform: number, encoding: number) => `${platform}.${encoding}`;

/** The outlines of a TrueType file, or undefined when its tables are missing. */
export function trueTypeOutlines(bytes: Uint8Array): OutlineFont | undefined {
  let reader: GlyphReader;
  const metrics = fontMetrics(bytes);
  try {
    const data = view(bytes),
      head = table(data, "head"),
      loca = table(data, "loca"),
      glyf = table(data, "glyf");
    if (head === undefined || loca === undefined || glyf === undefined || !metrics)
      return undefined;
    const long = data.getInt16(head + Head.LocaFormat) !== 0;
    reader = new GlyphReader(data, glyf, loca, long, metrics.glyphCount);
  } catch {
    return undefined;
  }
  const em = metrics.unitsPerEm || 1;
  let maps: CodeMaps | undefined, names: ReadonlyMap<string, number> | undefined;
  const codes = () => (maps ??= readMaps(bytes));
  const mapped = (platform: number, encoding: number, code: number) =>
    codes().get(key(platform, encoding))?.get(code) ?? 0;
  return {
    outline: remembered((glyph) =>
      reader
        .contours(glyph)
        .map((contour) =>
          contour.map(({ at: [x, y], on }): Contour => ({ at: [x / em, y / em], on })),
        )
        .flatMap(contourSegments),
    ),
    named: (name) => {
      names ??= new Map(postNames(bytes)?.map((each, glyph) => [each, glyph]));
      return names.get(name) ?? 0;
    },
    encoded: (code) => {
      for (const page of [0, ...SYMBOL_PAGES]) {
        const glyph = mapped(Platform.Windows, 0, page + code);
        if (glyph) return glyph;
      }
      return mapped(Platform.Macintosh, 0, code) || (codes().size ? 0 : code);
    },
    identified: (identifier) => identifier,
    character: (character) =>
      mapped(Platform.Windows, 1, character) ||
      [...codes()].find(([name]) => name.startsWith("0."))?.[1].get(character) ||
      0,
  };
}
