import { fontLineHeight, type Font } from "../fonts";
import { TextAlignment } from "../text-layout";
import { CARET_WIDTH } from "./constants";
import { lineIndexAt, logicalLines, type Lines } from "./document";
import { nextCharacter, type Span } from "./units";

export type Rect = readonly [x: number, y: number, width: number, height: number];

/** The width of a run of text in a font, or undefined where nothing can measure it. */
export type Measure = (text: string, font: Font) => number | undefined;

/** Where the text sits inside a view. */
export interface TextBox {
  readonly font: Font;
  /** Top-left of the first line. */
  readonly origin: readonly [number, number];
  /** The width lines align within, and wrap at when `wraps`. */
  readonly width?: number;
  readonly wraps: boolean;
  /** The height the lines are centred in, for a single-line field. */
  readonly height?: number;
  readonly alignment: number;
}

const HALF = 2;
const PROBE = "x";

/**
 * Approximate text geometry: lines break at line feeds and, in a wrapping box, at the last space
 * that fits, with widths measured in the box's font. Without a measuring canvas every offset
 * collapses to the start of its line.
 */
export class TextLayout {
  readonly lines: Lines;
  readonly lineHeight: number;
  private readonly measured: boolean;
  constructor(
    readonly text: string,
    private readonly box: TextBox,
    private readonly measure: Measure,
  ) {
    this.measured = measure(PROBE, box.font) !== undefined;
    this.lineHeight = fontLineHeight(box.font);
    this.lines =
      this.measured && box.wraps && box.width !== undefined
        ? this.wrapped(box.width)
        : logicalLines(text);
  }

  private width(value: string): number {
    return this.measured ? (this.measure(value, this.box.font) ?? 0) : 0;
  }

  private wrapped(limit: number): Lines {
    const result: Span[] = [];
    for (const [first, last] of logicalLines(this.text)) {
      let start = first;
      let cursor = first;
      let space = -1;
      while (start < last) {
        if (cursor >= last) {
          result.push([start, last]);
          break;
        }
        const next = nextCharacter(this.text, cursor);
        if (cursor > start && this.width(this.text.slice(start, next)) > limit) {
          const cut = space > start ? space : cursor;
          result.push([start, cut]);
          start = cut;
          cursor = cut;
          space = -1;
          continue;
        }
        if (/\s/u.test(this.text.slice(cursor, next))) space = next;
        cursor = next;
      }
      if (first === last) result.push([first, last]);
    }
    return result;
  }

  private top(): number {
    const { height, origin } = this.box;
    const spare = height === undefined ? 0 : height - this.lines.length * this.lineHeight;
    return origin[1] + Math.max(0, spare / HALF);
  }

  private left(index: number): number {
    const { origin, width, alignment } = this.box;
    const line = this.lines[index] ?? [0, 0];
    if (width === undefined || !this.measured) return origin[0];
    const spare = width - this.width(this.text.slice(line[0], line[1]).trimEnd());
    if (alignment === TextAlignment.Center) return origin[0] + Math.max(0, spare / HALF);
    return alignment === TextAlignment.Right ? origin[0] + Math.max(0, spare) : origin[0];
  }

  private horizontal(index: number, offset: number): number {
    const line = this.lines[index] ?? [0, 0];
    return this.left(index) + this.width(this.text.slice(line[0], offset));
  }

  caret(offset: number): Rect {
    const index = lineIndexAt(this.lines, offset, false);
    return [
      this.horizontal(index, offset),
      this.top() + index * this.lineHeight,
      CARET_WIDTH,
      this.lineHeight,
    ];
  }

  /** The part of a range on its first line. */
  first([start, end]: Span): Rect {
    const index = lineIndexAt(this.lines, start, false);
    const stop = Math.min(end, this.lines[index]?.[1] ?? end);
    const x = this.horizontal(index, start);
    return [
      x,
      this.top() + index * this.lineHeight,
      this.horizontal(index, stop) - x,
      this.lineHeight,
    ];
  }

  /** The offset in [low, high] nearest a point; the end of the range when widths are unknown. */
  closest([x, y]: readonly [number, number], [low, high]: Span): number {
    if (!this.measured) return high;
    const row = Math.floor((y - this.top()) / this.lineHeight);
    const index = Math.min(this.lines.length - 1, Math.max(0, row));
    const [start, end] = this.lines[index] ?? [0, 0];
    const from = Math.max(start, low);
    const to = Math.min(end, high);
    if (from >= to) return Math.min(high, Math.max(low, from));
    const stops = [from];
    while ((stops.at(-1) ?? to) < to) stops.push(nextCharacter(this.text, stops.at(-1) ?? to));
    let near = 0;
    let far = stops.length - 1;
    while (near < far) {
      const middle = Math.floor((near + far) / HALF);
      if (this.horizontal(index, stops[middle] ?? to) < x) near = middle + 1;
      else far = middle;
    }
    const after = stops[near] ?? to;
    const before = stops[Math.max(0, near - 1)] ?? from;
    const closer = x - this.horizontal(index, before) < this.horizontal(index, after) - x;
    return closer ? before : after;
  }
}
