import type { Point, Segment } from "../../core-graphics/paths";

/** What a CFF glyph program may call. */
export interface Subroutines {
  readonly local: readonly Uint8Array[];
  readonly global: readonly Uint8Array[];
}
const Op = {
  HStem: 1,
  VStem: 3,
  VMoveTo: 4,
  RLineTo: 5,
  HLineTo: 6,
  VLineTo: 7,
  RRCurveTo: 8,
  CallLocal: 10,
  Return: 11,
  Escape: 12,
  End: 14,
  HStemHM: 18,
  HintMask: 19,
  CounterMask: 20,
  RMoveTo: 21,
  HMoveTo: 22,
  VStemHM: 23,
  RCurveLine: 24,
  RLineCurve: 25,
  VVCurveTo: 26,
  HHCurveTo: 27,
  Short: 28,
  CallGlobal: 29,
  VHCurveTo: 30,
  HVCurveTo: 31,
} as const;
const Flex = { HFlex: 34, Flex: 35, HFlex1: 36, Flex1: 37 } as const;
/** The operands of a curve and of a move or line. */
const CURVE = 6;
const POINT = 2;
const SIDE = 4;
const FLEX_POINTS = 12;
const FIRST_NUMBER = 32;
const Number_ = { Small: 247, Negative: 251, Fixed: 255, Bias: 139, Base: 108 } as const;
const BYTE_BITS = 8;
const FIXED_ONE = 0x1_0000;
const MAX_CALLS = 10;
const MAX_WORK = 200_000;
const Bias = { Few: 1240, Some: 33_900, Small: 107, Middle: 1131, Large: 32_768 } as const;

const bias = (count: number) =>
  count < Bias.Few ? Bias.Small : count < Bias.Some ? Bias.Middle : Bias.Large;

/** Runs one Type 2 glyph program and gives its outline in font units. */
export class CharstringRunner {
  private x = 0;
  private y = 0;
  private stems = 0;
  private work = 0;
  private open = false;
  private ended = false;
  private stack: number[] = [];
  readonly segments: Segment[] = [];
  /** The base and accent a glyph is made of, for fonts that still use `endchar` that way. */
  accents: { readonly at: Point; readonly base: number; readonly accent: number } | undefined;

  constructor(private readonly subroutines: Subroutines) {}

  run(program: Uint8Array): readonly Segment[] {
    this.execute(program, 0);
    this.close();
    return this.segments;
  }
  private close(): void {
    if (this.open) this.segments.push({ op: "close" });
    this.open = false;
  }
  private move(dx: number, dy: number): void {
    this.close();
    this.x += dx;
    this.y += dy;
    this.segments.push({ op: "move", to: [this.x, this.y] });
    this.open = true;
  }
  private line(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.segments.push({ op: "line", to: [this.x, this.y] });
  }
  private curve([a = 0, b = 0, c = 0, d = 0, e = 0, f = 0]: readonly number[]): void {
    const first: Point = [this.x + a, this.y + b],
      second: Point = [first[0] + c, first[1] + d];
    this.x = second[0] + e;
    this.y = second[1] + f;
    this.segments.push({ op: "curve", first, second, to: [this.x, this.y] });
  }
  private lines(values: readonly number[]): void {
    for (let at = 0; at + 1 < values.length; at += POINT)
      this.line(values[at] ?? 0, values[at + 1] ?? 0);
  }
  private curves(values: readonly number[]): void {
    for (let at = 0; at + CURVE <= values.length; at += CURVE)
      this.curve(values.slice(at, at + CURVE));
  }
  /** Lines or curves that start along one axis and take turns with the other. */
  private alternatingLines(horizontal: boolean): void {
    this.stack.forEach((value, index) => {
      const across = (index % POINT === 0) === horizontal;
      this.line(across ? value : 0, across ? 0 : value);
    });
  }
  private alternatingCurves(startHorizontal: boolean): void {
    let horizontal = startHorizontal;
    for (let at = 0; at + SIDE <= this.stack.length; at += SIDE) {
      const [a = 0, b = 0, c = 0, d = 0, last = 0] = this.stack.slice(at);
      const extra = this.stack.length - at === SIDE + 1 ? last : 0;
      this.curve(horizontal ? [a, 0, b, c, extra, d] : [0, a, b, c, d, extra]);
      horizontal = !horizontal;
    }
  }
  private parallelCurves(horizontal: boolean): void {
    let at = this.stack.length % SIDE ? 1 : 0,
      side = at ? (this.stack[0] ?? 0) : 0;
    for (; at + SIDE <= this.stack.length; at += SIDE) {
      const [a = 0, b = 0, c = 0, d = 0] = this.stack.slice(at);
      this.curve(horizontal ? [a, side, b, c, d, 0] : [side, a, b, c, 0, d]);
      side = 0;
    }
  }
  private flex(kind: number): void {
    const s = this.stack;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0, k = 0] = s;
    if (kind === Flex.Flex) this.curves(s.slice(0, FLEX_POINTS));
    else if (kind === Flex.HFlex) this.curves([a, 0, b, c, d, 0, e, 0, f, -c, g, 0]);
    else if (kind === Flex.HFlex1) this.curves([a, b, c, d, e, 0, f, 0, g, h, i, -(b + d + h)]);
    else if (kind === Flex.Flex1) {
      const dx = a + c + e + g + i,
        dy = b + d + f + h + j;
      const across = Math.abs(dx) > Math.abs(dy);
      this.curves([a, b, c, d, e, f, g, h, i, j, across ? k : -dx, across ? -dy : k]);
    }
  }
  private stem(): void {
    this.stems += this.stack.length >> 1;
    this.stack = [];
  }
  private finish(): void {
    if (this.stack.length >= SIDE) {
      const [x = 0, y = 0, base = 0, accent = 0] = this.stack.slice(-SIDE);
      this.accents = { at: [x, y], base, accent };
    }
    this.ended = true;
  }
  private call(list: readonly Uint8Array[], depth: number): void {
    const program = list[(this.stack.pop() ?? 0) + bias(list.length)];
    if (program && depth < MAX_CALLS) this.execute(program, depth + 1);
  }
  private execute(program: Uint8Array, depth: number): void {
    const data = new DataView(program.buffer, program.byteOffset, program.byteLength);
    for (let at = 0; at < program.length && !this.ended;) {
      if (++this.work > MAX_WORK) throw new Error("A glyph program does not end.");
      const byte = data.getUint8(at++);
      if (byte >= FIRST_NUMBER || byte === Op.Short) {
        at += this.number(data, at, byte);
        continue;
      }
      if (byte === Op.Return) return;
      if (byte === Op.CallLocal) this.call(this.subroutines.local, depth);
      else if (byte === Op.CallGlobal) this.call(this.subroutines.global, depth);
      else {
        if (byte === Op.Escape) this.flex(data.getUint8(at++));
        else if (byte === Op.HintMask || byte === Op.CounterMask) {
          this.stem();
          at += Math.ceil(this.stems / BYTE_BITS);
        } else this.draw(byte);
        this.stack = [];
      }
    }
  }
  /** Pushes a number and tells how many more bytes it took. */
  private number(data: DataView, at: number, byte: number): number {
    if (byte === Op.Short) {
      this.stack.push(data.getInt16(at));
      return Int16Array.BYTES_PER_ELEMENT;
    }
    if (byte === Number_.Fixed) {
      this.stack.push(data.getInt32(at) / FIXED_ONE);
      return Int32Array.BYTES_PER_ELEMENT;
    }
    if (byte < Number_.Small) {
      this.stack.push(byte - Number_.Bias);
      return 0;
    }
    const low = data.getUint8(at);
    this.stack.push(
      byte < Number_.Negative
        ? ((byte - Number_.Small) << BYTE_BITS) + low + Number_.Base
        : -((byte - Number_.Negative) << BYTE_BITS) - low - Number_.Base,
    );
    return 1;
  }
  private draw(operator: number): void {
    const { stack } = this,
      last = stack.at(-1) ?? 0;
    switch (operator) {
      case Op.HStem:
      case Op.VStem:
      case Op.HStemHM:
      case Op.VStemHM:
        this.stem();
        break;
      case Op.RMoveTo:
        this.move(stack.at(-POINT) ?? 0, last);
        break;
      case Op.HMoveTo:
        this.move(last, 0);
        break;
      case Op.VMoveTo:
        this.move(0, last);
        break;
      case Op.RLineTo:
        this.lines(stack);
        break;
      case Op.HLineTo:
        this.alternatingLines(true);
        break;
      case Op.VLineTo:
        this.alternatingLines(false);
        break;
      case Op.RRCurveTo:
        this.curves(stack);
        break;
      case Op.RCurveLine:
        this.curves(stack.slice(0, -POINT));
        this.lines(stack.slice(-POINT));
        break;
      case Op.RLineCurve:
        this.lines(stack.slice(0, -CURVE));
        this.curves(stack.slice(-CURVE));
        break;
      case Op.HHCurveTo:
        this.parallelCurves(true);
        break;
      case Op.VVCurveTo:
        this.parallelCurves(false);
        break;
      case Op.HVCurveTo:
        this.alternatingCurves(true);
        break;
      case Op.VHCurveTo:
        this.alternatingCurves(false);
        break;
      case Op.End:
        this.finish();
    }
  }
}
