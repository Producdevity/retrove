import type { Point, Segment } from "../../graphics/core-graphics/paths";

/** Type 2 charstring operators. */
const Op = {
  HStem: 1,
  VStem: 3,
  VMoveTo: 4,
  RLineTo: 5,
  HLineTo: 6,
  VLineTo: 7,
  RRCurveTo: 8,
  CallSubr: 10,
  Return: 11,
  Escape: 12,
  EndChar: 14,
  HStemHm: 18,
  HintMask: 19,
  CntrMask: 20,
  RMoveTo: 21,
  HMoveTo: 22,
  VStemHm: 23,
  RCurveLine: 24,
  RLineCurve: 25,
  VVCurveTo: 26,
  HHCurveTo: 27,
  ShortInt: 28,
  CallGSubr: 29,
  VHCurveTo: 30,
  HVCurveTo: 31,
} as const;
const Flex = { HFlex: 34, Flex: 35, HFlex1: 36, Flex1: 37 } as const;
const Encoded = {
  One: 32,
  Positive: 247,
  Negative: 251,
  Fixed: 255,
  Bias: 139,
  Two: 108,
} as const;
const BYTE = 256;
const HALF = 0.5;
const FIXED_ONE = 0x10000;
const HINTS_PER_BYTE = 8;
const LINE = 2;
const CURVE = 6;
const FLEX_POINTS = 12;
const SHORT_CURVE = 4;
const MOST_NESTED = 10;
const FEW_SUBROUTINES = 1240;
const SOME_SUBROUTINES = 33900;
const SubroutineBias = { Few: 107, Some: 1131, Many: 32768 } as const;
const signed = (byte: number): number => (byte >= BYTE * HALF ? byte - BYTE : byte);
const bias = (count: number): number =>
  count < FEW_SUBROUTINES
    ? SubroutineBias.Few
    : count < SOME_SUBROUTINES
      ? SubroutineBias.Some
      : SubroutineBias.Many;

/** Runs the program that draws one glyph of a CFF font. */
export class CharstringRunner {
  readonly segments: Segment[] = [];
  #stack: number[] = [];
  #x = 0;
  #y = 0;
  #hints = 0;
  #open = false;
  /** The first operator that clears the stack may have the glyph's width before its numbers. */
  #widthRead = false;
  constructor(
    private readonly global: readonly Uint8Array[],
    private readonly local: readonly Uint8Array[],
  ) {}

  /** Runs a program; false once the glyph has ended. */
  run(code: Uint8Array, depth = 0): boolean {
    if (depth > MOST_NESTED) return false;
    let at = 0;
    while (at < code.length) {
      const byte = code[at++] ?? 0;
      if (byte === Op.ShortInt) {
        this.#stack.push(signed(code[at] ?? 0) * BYTE + (code[at + 1] ?? 0));
        at += Int16Array.BYTES_PER_ELEMENT;
      } else if (byte >= Encoded.One) at = this.#number(code, byte, at);
      else if (byte === Op.CallSubr || byte === Op.CallGSubr) {
        const list = byte === Op.CallSubr ? this.local : this.global,
          called = list[(this.#stack.pop() ?? 0) + bias(list.length)];
        if (called && !this.run(called, depth + 1)) return false;
      } else if (byte === Op.Return) return true;
      else if (byte === Op.HintMask || byte === Op.CntrMask) {
        this.#stems();
        at += Math.ceil(this.#hints / HINTS_PER_BYTE);
      } else if (byte === Op.Escape) this.#flex(code[at++] ?? 0);
      else if (byte === Op.EndChar) {
        this.#close();
        return false;
      } else this.#draw(byte);
    }
    return true;
  }
  #number(code: Uint8Array, byte: number, at: number): number {
    const next = code[at] ?? 0;
    if (byte < Encoded.Positive) {
      this.#stack.push(byte - Encoded.Bias);
      return at;
    }
    if (byte < Encoded.Fixed) {
      this.#stack.push(
        byte < Encoded.Negative
          ? (byte - Encoded.Positive) * BYTE + next + Encoded.Two
          : -(byte - Encoded.Negative) * BYTE - next - Encoded.Two,
      );
      return at + 1;
    }
    const data = new DataView(code.buffer, code.byteOffset + at, Int32Array.BYTES_PER_ELEMENT);
    this.#stack.push(data.getInt32(0) / FIXED_ONE);
    return at + Int32Array.BYTES_PER_ELEMENT;
  }
  /** The numbers of a move, less the width in front of the first one. */
  #moved(count: number): number[] {
    const values = this.#take();
    if (!this.#widthRead && values.length > count) values.shift();
    this.#widthRead = true;
    return values;
  }
  #take(): number[] {
    const values = this.#stack;
    this.#stack = [];
    return values;
  }
  #stems(): void {
    const values = this.#take();
    this.#hints += Math.floor(values.length / LINE);
    this.#widthRead = true;
  }
  #close(): void {
    if (this.#open) this.segments.push({ op: "close" });
    this.#open = false;
  }
  #step(dx: number, dy: number): Point {
    this.#x += dx;
    this.#y += dy;
    return [this.#x, this.#y];
  }
  #move(dx = 0, dy = 0): void {
    this.#close();
    this.segments.push({ op: "move", to: this.#step(dx, dy) });
    this.#open = true;
  }
  #lines(values: readonly number[]): void {
    for (let at = 0; at + 1 < values.length; at += LINE)
      this.segments.push({ op: "line", to: this.#step(values[at] ?? 0, values[at + 1] ?? 0) });
  }
  #curves(values: readonly number[]): void {
    for (let at = 0; at + CURVE <= values.length; at += CURVE) {
      const [ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0] = values.slice(at, at + CURVE);
      const first = this.#step(ax, ay),
        second = this.#step(bx, by);
      this.segments.push({ op: "curve", first, second, to: this.#step(cx, cy) });
    }
  }
  #draw(operator: number): void {
    switch (operator) {
      case Op.HStem:
      case Op.VStem:
      case Op.HStemHm:
      case Op.VStemHm:
        this.#stems();
        break;
      case Op.RMoveTo:
        this.#move(...this.#moved(LINE));
        break;
      case Op.HMoveTo:
        this.#move(this.#moved(1)[0]);
        break;
      case Op.VMoveTo:
        this.#move(0, this.#moved(1)[0]);
        break;
      case Op.RLineTo:
        this.#lines(this.#take());
        break;
      case Op.HLineTo:
      case Op.VLineTo:
        this.#take().forEach((value, index) =>
          this.#lines((index % LINE === 0) === (operator === Op.HLineTo) ? [value, 0] : [0, value]),
        );
        break;
      case Op.RRCurveTo:
        this.#curves(this.#take());
        break;
      case Op.RCurveLine: {
        const values = this.#take();
        this.#curves(values.slice(0, -LINE));
        this.#lines(values.slice(-LINE));
        break;
      }
      case Op.RLineCurve: {
        const values = this.#take();
        this.#lines(values.slice(0, -CURVE));
        this.#curves(values.slice(-CURVE));
        break;
      }
      case Op.HHCurveTo:
      case Op.VVCurveTo:
        this.#straight(this.#take(), operator === Op.HHCurveTo);
        break;
      case Op.HVCurveTo:
      case Op.VHCurveTo:
        this.#turning(this.#take(), operator === Op.HVCurveTo);
        break;
      default:
        this.#take();
    }
  }
  /** Curves that start and end along the same axis. */
  #straight(values: number[], level: boolean): void {
    let across = values.length % SHORT_CURVE ? (values.shift() ?? 0) : 0;
    for (let at = 0; at + SHORT_CURVE <= values.length; at += SHORT_CURVE) {
      const [a = 0, bx = 0, by = 0, c = 0] = values.slice(at, at + SHORT_CURVE);
      this.#curves(level ? [a, across, bx, by, c, 0] : [across, a, bx, by, 0, c]);
      across = 0;
    }
  }
  /** Curves that start along one axis and end along the other, by turns. */
  #turning(values: readonly number[], startsLevel: boolean): void {
    let level = startsLevel;
    for (let at = 0; at + SHORT_CURVE <= values.length; at += SHORT_CURVE) {
      const [a = 0, bx = 0, by = 0, c = 0] = values.slice(at, at + SHORT_CURVE);
      const last = values.length - at === SHORT_CURVE + 1 ? (values.at(-1) ?? 0) : 0;
      this.#curves(level ? [a, 0, bx, by, last, c] : [0, a, bx, by, c, last]);
      level = !level;
    }
  }
  #flex(operator: number): void {
    const values = this.#take(),
      [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0, k = 0] = values;
    if (operator === Flex.Flex) this.#curves(values.slice(0, FLEX_POINTS));
    else if (operator === Flex.HFlex) this.#curves([a, 0, b, c, d, 0, e, 0, f, -c, g, 0]);
    else if (operator === Flex.HFlex1)
      this.#curves([a, b, c, d, e, 0, f, 0, g, h, i, -(b + d + h)]);
    else if (operator === Flex.Flex1) {
      const dx = a + c + e + g + i,
        dy = b + d + f + h + j;
      const end = Math.abs(dx) > Math.abs(dy) ? [k, -dy] : [-dx, k];
      this.#curves([a, b, c, d, e, f, g, h, i, j, ...end]);
    }
  }
}
