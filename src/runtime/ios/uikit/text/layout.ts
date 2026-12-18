import type { Font } from "../fonts";
import { fontLineHeight } from "../fonts";
import { fontAscender, fontDescender } from "../font-metrics";
import { LineBreak } from "../text-layout";

export interface Shadow {
  readonly dx: number;
  readonly dy: number;
  readonly blur: number;
  readonly color: string;
}
export interface Style {
  readonly font: Font;
  readonly color: string;
  readonly background: string | undefined;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly kern: number;
  readonly baseline: number;
  readonly shadow: Shadow | undefined;
  readonly alignment: number;
  readonly lineBreak: number;
  readonly lineSpacing: number;
  readonly minimumLineHeight: number;
  readonly maximumLineHeight: number;
}
export interface StyledRun {
  readonly start: number;
  readonly length: number;
  readonly style: Style;
}
export interface Piece {
  readonly text: string;
  readonly style: Style;
  readonly width: number;
}
export interface Line {
  pieces: Piece[];
  width: number;
  height: number;
  /** Distance from the top of the line to its baseline. */
  baseline: number;
  alignment: number;
}
export interface LayoutOptions {
  readonly width: number;
  readonly maximumLines: number;
}
export type Measure = (text: string, style: Style) => number;

const TOKEN = /\n|[^\S\n]+|\S+/g;
const HALF = 2;
const lineMetrics = (style: Style): { height: number; baseline: number } => {
  const natural = fontLineHeight(style.font),
    ascender = fontAscender(style.font),
    content = ascender - fontDescender(style.font);
  const height = Math.min(
    style.maximumLineHeight > 0 ? style.maximumLineHeight : Infinity,
    Math.max(style.minimumLineHeight, natural),
  );
  return { height, baseline: (height - content) / HALF + ascender };
};

function piecesOf(
  text: string,
  runs: readonly StyledRun[],
  start: number,
  end: number,
  measure: Measure,
): Piece[] {
  const pieces: Piece[] = [];
  for (const run of runs) {
    const from = Math.max(start, run.start),
      to = Math.min(end, run.start + run.length);
    if (from >= to) continue;
    const slice = text.slice(from, to);
    pieces.push({ text: slice, style: run.style, width: measure(slice, run.style) });
  }
  return pieces;
}

class LineBuilder {
  readonly lines: Line[] = [];
  private current: Piece[] = [];
  constructor(private readonly fallback: Style) {}
  get width(): number {
    return this.current.reduce((sum, piece) => sum + piece.width, 0);
  }
  get empty(): boolean {
    return this.current.length === 0;
  }
  add(pieces: Piece[]): void {
    this.current.push(...pieces);
  }
  finish(style: Style = this.fallback): void {
    while (this.current.length && /^\s+$/.test(this.current[this.current.length - 1]?.text ?? "x"))
      this.current.pop();
    const styles = this.current.length ? this.current.map((piece) => piece.style) : [style];
    const metrics = styles.map(lineMetrics);
    const first = styles[0] ?? style;
    this.lines.push({
      pieces: this.current,
      width: this.width,
      height: Math.max(...metrics.map((each) => each.height)),
      baseline: Math.max(...metrics.map((each) => each.baseline)),
      alignment: first.alignment,
    });
    this.current = [];
  }
}

/** Greedy wrapping of styled text; the result's heights include the paragraph line spacing. */
export function layoutAttributed(
  text: string,
  runs: readonly StyledRun[],
  options: LayoutOptions,
  measure: Measure,
): Line[] {
  const fallback = runs[0]?.style;
  if (!fallback) return [];
  const builder = new LineBuilder(fallback);
  const styleAt = (index: number) =>
    runs.find((run) => index >= run.start && index < run.start + run.length)?.style ?? fallback;
  const full = () => options.maximumLines > 0 && builder.lines.length >= options.maximumLines;
  for (const match of text.matchAll(TOKEN)) {
    if (full()) break;
    const start = match.index,
      token = match[0];
    const style = styleAt(start);
    if (token === "\n") {
      builder.finish(style);
      continue;
    }
    const pieces = piecesOf(text, runs, start, start + token.length, measure);
    const width = pieces.reduce((sum, piece) => sum + piece.width, 0);
    const space = /^\s/.test(token);
    const wrapping = style.lineBreak === LineBreak.Word || style.lineBreak === LineBreak.Character;
    if (!space && wrapping && !builder.empty && builder.width + width > options.width)
      builder.finish();
    if (space && builder.empty && builder.lines.length) continue;
    builder.add(pieces);
  }
  if (!full() && (!builder.empty || !builder.lines.length || text.endsWith("\n"))) builder.finish();
  const lines =
    options.maximumLines > 0 ? builder.lines.slice(0, options.maximumLines) : builder.lines;
  return lines.map((line, index) => {
    const spacing = line.pieces[0]?.style.lineSpacing ?? 0;
    return index < lines.length - 1 ? { ...line, height: line.height + spacing } : line;
  });
}

export function layoutSize(lines: readonly Line[]): [number, number] {
  return [
    Math.max(0, ...lines.map((line) => line.width)),
    lines.reduce((sum, line) => sum + line.height, 0),
  ];
}
