import type { Point, Segment } from "../../graphics/core-graphics/paths";
import { TableReader } from "./reader";

const Head = { LocaFormat: 50 } as const;
const GLYPH_COUNT = 4;
const LONG = 4;
const SHORT = 2;
const HEADER_BYTES = 10;
const PointFlag = { OnCurve: 1, ShortX: 2, ShortY: 4, Repeat: 8, SameX: 16, SameY: 32 } as const;
const Part = {
  Words: 1,
  Offsets: 2,
  Scale: 8,
  More: 32,
  TwoScales: 64,
  Matrix: 128,
} as const;
/** 1 in the 2.14 numbers of a component's matrix. */
const FIXED_ONE = 0x4000;
/** Fonts that nest components without end are broken. */
const MOST_NESTED = 8;
const HALF = 0.5;
const WORD_MASK = 0xffff;
const BYTE_MASK = 0xff;

interface OutlinePoint {
  readonly x: number;
  readonly y: number;
  readonly on: boolean;
}
type Contour = OutlinePoint[];
const middle = (first: OutlinePoint, second: OutlinePoint): OutlinePoint => ({
  x: (first.x + second.x) * HALF,
  y: (first.y + second.y) * HALF,
  on: true,
});
const point = ({ x, y }: OutlinePoint): Point => [x, y];

/** A closed TrueType contour, whose missing points are halfway between two control points. */
function contourSegments(contour: Contour): Segment[] {
  const [first] = contour,
    last = contour.at(-1);
  if (!first || !last) return [];
  const start = first.on ? first : last.on ? last : middle(first, last);
  const points = first.on ? contour.slice(1) : last.on ? contour.slice(0, -1) : contour;
  const segments: Segment[] = [{ op: "move", to: point(start) }];
  let control: OutlinePoint | undefined;
  for (const each of [...points, start]) {
    if (each.on) {
      segments.push(
        control
          ? { op: "quad", control: point(control), to: point(each) }
          : { op: "line", to: point(each) },
      );
      control = undefined;
      continue;
    }
    if (control)
      segments.push({ op: "quad", control: point(control), to: point(middle(control, each)) });
    control = each;
  }
  segments.push({ op: "close" });
  return segments;
}

/** The outlines in the glyf table of a TrueType font, in font units. */
export class GlyfOutlines {
  private constructor(
    private readonly glyf: TableReader,
    private readonly loca: TableReader,
    private readonly long: boolean,
    private readonly count: number,
  ) {}
  static open(bytes: Uint8Array): GlyfOutlines | undefined {
    const head = TableReader.open(bytes, "head"),
      maxp = TableReader.open(bytes, "maxp"),
      loca = TableReader.open(bytes, "loca"),
      glyf = TableReader.open(bytes, "glyf");
    if (!head || !maxp || !loca || !glyf) return undefined;
    return new GlyfOutlines(glyf, loca, head.i16(Head.LocaFormat) !== 0, maxp.u16(GLYPH_COUNT));
  }
  segments(glyph: number): Segment[] | undefined {
    return glyph < this.count ? this.contours(glyph, 0).flatMap(contourSegments) : undefined;
  }
  private offset(glyph: number): number {
    return this.long ? this.loca.u32(glyph * LONG) : this.loca.u16(glyph * SHORT) * SHORT;
  }
  private contours(glyph: number, depth: number): Contour[] {
    if (glyph >= this.count || depth > MOST_NESTED) return [];
    const at = this.offset(glyph);
    if (this.offset(glyph + 1) <= at) return [];
    const count = this.glyf.i16(at);
    return count >= 0
      ? this.simple(at + HEADER_BYTES, count)
      : this.composite(at + HEADER_BYTES, depth);
  }
  private simple(start: number, count: number): Contour[] {
    const { glyf } = this;
    const ends = Array.from({ length: count }, (_, index) => glyf.u16(start + index * SHORT)),
      total = (ends.at(-1) ?? -1) + 1;
    let at = start + count * SHORT;
    at += SHORT + glyf.u16(at);
    const flags: number[] = [];
    while (flags.length < total) {
      const flag = glyf.u8(at++);
      const repeats = flag & PointFlag.Repeat ? glyf.u8(at++) : 0;
      for (let index = 0; index <= repeats; index++) flags.push(flag);
    }
    const axis = (short: number, same: number): number[] => {
      let value = 0;
      return flags.slice(0, total).map((flag) => {
        if (flag & short) value += flag & same ? glyf.u8(at++) : -glyf.u8(at++);
        else if (!(flag & same)) {
          value += glyf.i16(at);
          at += SHORT;
        }
        return value;
      });
    };
    const xs = axis(PointFlag.ShortX, PointFlag.SameX),
      ys = axis(PointFlag.ShortY, PointFlag.SameY);
    let from = 0;
    return ends.map((end) => {
      const contour = xs.slice(from, end + 1).map((x, index) => ({
        x,
        y: ys[from + index] ?? 0,
        on: Boolean((flags[from + index] ?? 0) & PointFlag.OnCurve),
      }));
      from = end + 1;
      return contour;
    });
  }
  private composite(start: number, depth: number): Contour[] {
    const { glyf } = this,
      made: Contour[] = [];
    let at = start,
      flags: number = Part.More;
    const word = () => {
      const value = glyf.i16(at);
      at += SHORT;
      return value;
    };
    while (flags & Part.More) {
      flags = word();
      const part = this.contours(word() & WORD_MASK, depth + 1);
      let dx = 0,
        dy = 0;
      if (flags & Part.Words) {
        dx = word();
        dy = word();
      } else {
        dx = glyf.i8(at++);
        dy = glyf.i8(at++);
      }
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & Part.Scale) a = d = word() / FIXED_ONE;
      else if (flags & Part.TwoScales) {
        a = word() / FIXED_ONE;
        d = word() / FIXED_ONE;
      } else if (flags & Part.Matrix) {
        a = word() / FIXED_ONE;
        b = word() / FIXED_ONE;
        c = word() / FIXED_ONE;
        d = word() / FIXED_ONE;
      }
      const placed = part.map((contour) =>
        contour.map(({ x, y, on }) => ({ x: a * x + c * y, y: b * x + d * y, on })),
      );
      if (!(flags & Part.Offsets)) {
        // The numbers name a point of the glyph so far and one of the part, which meet.
        const mask = flags & Part.Words ? WORD_MASK : BYTE_MASK;
        const anchor = made.flat()[dx & mask],
          meets = placed.flat()[dy & mask];
        dx = (anchor?.x ?? 0) - (meets?.x ?? 0);
        dy = (anchor?.y ?? 0) - (meets?.y ?? 0);
      }
      for (const contour of placed)
        made.push(contour.map(({ x, y, on }) => ({ x: x + dx, y: y + dy, on })));
    }
    return made;
  }
}
