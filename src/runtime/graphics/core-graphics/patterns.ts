import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { AffineTransform } from "./affine";
import type { RasterContext } from "./bitmap-context";
import type { Imports } from "./context-calls";
import {
  patternLayout,
  registerPatternPaint,
  type PatternGeometry,
  type PatternPaint,
} from "./pattern-place";
import { QuartzTable, type TableMemory } from "./quartz-table";
import type { ContextObject } from "./quartz-types";

/** The stored CGPattern: its geometry and the guest callback that draws one cell. */
export interface PatternObject extends PatternGeometry {
  readonly info: number;
  readonly draw: number;
  readonly release: number;
  readonly colored: boolean;
  /** Rendered cells by layout and color, so repeated SetFillPattern calls draw once. */
  readonly cells: Map<string, PatternPaint>;
}
export interface PatternHost extends TableMemory {
  context(pointer: number): ContextObject | undefined;
  /** A transparent surface for one cell. */
  createCell(width: number, height: number): RasterContext;
  /** A CGContext over the cell surface. */
  addContext(canvas: RasterContext): number;
  release(pointer: number): Promise<void>;
  floats(address: number, count: number): number[];
  readWord(address: number): number;
  /** The component count of a color space, and the color space a pattern space paints through. */
  components(space: number): number | undefined;
  baseOf(space: number): number | undefined;
  color(space: number, values: readonly number[]): string;
  /** The pattern and component values of a pattern CGColor. */
  patternColor(color: number): { pattern: number; components: readonly number[] } | undefined;
  callGuest?: ((target: number, args: number[]) => Promise<number>) | undefined;
}
const Create = {
  Info: 0,
  Bounds: 1,
  Matrix: 5,
  XStep: 11,
  YStep: 12,
  Tiling: 13,
  Colored: 14,
  Callbacks: 15,
} as const;
const Paint = { Context: 0, Pattern: 1, Components: 2 } as const;
const Phase = { Context: 0, Width: 1, Height: 2 } as const;
const Callback = { Draw: 1, Release: 2 } as const;
const BOUNDS_FLOATS = 4;
const MATRIX_FLOATS = 6;
const BOOL_MASK = 0xff;
/** Cells whose bounds overlap their neighbours are drawn at most this many times per axis. */
const MAX_OVERLAP = 4;

const overlap = (size: number, step: number): number =>
  Math.min(MAX_OVERLAP, Math.max(1, Math.ceil(size / step)));

/** The guest's CGPatternCreate arguments, or undefined when the pattern cannot be drawn. */
function parsePattern(
  a: GuestArguments,
  readWord: (address: number) => number,
): PatternObject | undefined {
  const callbacks = a(Create.Callbacks),
    draw = callbacks ? readWord(callbacks + Callback.Draw * WORD_BYTES) : 0;
  const floats = (first: number, count: number) =>
    Array.from({ length: count }, (_, index) => floatFromBits(a(first + index)));
  const [x = 0, y = 0, width = 0, height = 0] = floats(Create.Bounds, BOUNDS_FLOATS);
  const [ma = 1, mb = 0, mc = 0, md = 1, mx = 0, my = 0] = floats(Create.Matrix, MATRIX_FLOATS);
  const xStep = floatFromBits(a(Create.XStep)),
    yStep = floatFromBits(a(Create.YStep));
  if (!draw || !(xStep > 0) || !(yStep > 0)) return undefined;
  return {
    info: a(Create.Info),
    draw,
    release: readWord(callbacks + Callback.Release * WORD_BYTES),
    bounds: [x, y, width, height],
    matrix: [ma, mb, mc, md, mx, my],
    xStep,
    yStep,
    colored: Boolean(a(Create.Colored) & BOOL_MASK),
    cells: new Map(),
  };
}

/** Draws the pattern's cell through the guest callback, once per overlapping neighbour. */
async function renderCell(
  host: PatternHost,
  pattern: PatternObject,
  base: AffineTransform,
  color: string,
): Promise<PatternPaint | undefined> {
  const layout = patternLayout(pattern, base);
  const [, , width, height] = pattern.bounds;
  const cell = host.createCell(layout.width, layout.height);
  const [a, b, c, d, tx, ty] = layout.cell;
  for (let row = 0; row < overlap(height, pattern.yStep); row++) {
    for (let column = 0; column < overlap(width, pattern.xStep); column++) {
      const shiftX = -column * pattern.xStep,
        shiftY = -row * pattern.yStep;
      cell.setTransform(a, b, c, d, tx + shiftX * a + shiftY * c, ty + shiftX * b + shiftY * d);
      if (!pattern.colored) {
        cell.fillStyle = color;
        cell.strokeStyle = color;
      }
      const context = host.addContext(cell);
      if (!context) return undefined;
      await host.callGuest?.(pattern.draw, [pattern.info, context]);
      await host.release(context);
    }
  }
  const style = cell.createPattern(cell.canvas, "repeat");
  return style ? { pattern: style, local: layout.local } : undefined;
}

/** CGPattern, pattern color spaces and the pattern fill and stroke calls. */
export function patternImports(host: PatternHost) {
  const patterns = new QuartzTable<PatternObject>(host, async ({ release, info }) => {
    if (release) await host.callGuest?.(release, [info]);
  });

  async function paint(
    context: number,
    handle: number,
    values: readonly number[],
    stroke: boolean,
  ): Promise<void> {
    const object = host.context(context),
      pattern = patterns.get(handle);
    if (!object || !pattern || !host.callGuest) return;
    const space = stroke ? object.strokeSpace : object.fillSpace;
    const base = host.baseOf(space);
    const color = pattern.colored || base === undefined ? "black" : host.color(base, values);
    const layout = patternLayout(pattern, object.base);
    const key = `${layout.width}x${layout.height}:${color}`;
    let cached = pattern.cells.get(key);
    if (!cached) {
      cached = await renderCell(host, pattern, object.base, color);
      if (!cached) return;
      pattern.cells.set(key, cached);
    }
    registerPatternPaint(cached);
    if (stroke) object.canvas.strokeStyle = cached.pattern;
    else object.canvas.fillStyle = cached.pattern;
  }

  /** The components a SetFill/StrokePattern call passes: the base color, then alpha. */
  const read = (object: ContextObject | undefined, pointer: number, stroke: boolean) => {
    const space = object && (stroke ? object.strokeSpace : object.fillSpace);
    const base = space === undefined ? undefined : host.baseOf(space);
    const count = (base === undefined ? 0 : (host.components(base) ?? 0)) + 1;
    return pointer ? host.floats(pointer, count) : [1];
  };
  const setPattern = (a: GuestArguments, stroke: boolean) =>
    paint(
      a(Paint.Context),
      a(Paint.Pattern),
      read(host.context(a(Paint.Context)), a(Paint.Components), stroke),
      stroke,
    );
  const imports: Imports = {
    _CGPatternCreate: (a) => {
      const pattern = parsePattern(a, (address) => host.readWord(address));
      return pattern ? patterns.add(pattern) : 0;
    },
    _CGPatternRetain: (a) => (a(0) ? patterns.retain(a(0)) : 0),
    _CGPatternRelease: (a) => patterns.release(a(0)),
    _CGContextSetFillPattern: (a) => setPattern(a, false),
    _CGContextSetStrokePattern: (a) => setPattern(a, true),
    _CGContextSetPatternPhase: (a) => {
      const object = host.context(a(Phase.Context));
      if (object) object.phase = [floatFromBits(a(Phase.Width)), floatFromBits(a(Phase.Height))];
    },
  };
  const applyColor = (context: number, color: number, stroke: boolean) => {
    const value = host.patternColor(color);
    return value ? paint(context, value.pattern, value.components, stroke) : undefined;
  };
  return { imports, patterns, applyColor };
}
