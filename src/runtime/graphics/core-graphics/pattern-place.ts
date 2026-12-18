import { concat, invert, type AffineTransform } from "./affine";
import type { RasterContext } from "./bitmap-context";

/** What the rendered cell of a CGPattern needs to be placed in the context it paints into. */
export interface PatternPaint {
  readonly pattern: CanvasPattern;
  /** Cell pixels to pattern space, followed by the pattern matrix. */
  readonly local: AffineTransform;
}
export interface PatternGeometry {
  readonly bounds: readonly [number, number, number, number];
  readonly matrix: AffineTransform;
  readonly xStep: number;
  readonly yStep: number;
}
export interface PatternLayout {
  readonly width: number;
  readonly height: number;
  /** Pattern space to cell pixels, y flipped so the cell reads like a y-up context. */
  readonly cell: AffineTransform;
  readonly local: AffineTransform;
}
type Placed = Pick<RasterContext, "fillStyle" | "strokeStyle" | "getTransform">;
interface PatternTarget {
  readonly canvas: Placed;
  readonly base: AffineTransform;
  readonly phase: readonly [number, number];
}
/** Largest cell side in pixels; a coarser cell is drawn than the pattern asks for beyond it. */
const MAX_CELL = 2048;
const paints = new WeakMap<object, PatternPaint>();

export const registerPatternPaint = (paint: PatternPaint): void =>
  void paints.set(paint.pattern, paint);

/** The cell size and transforms for painting `pattern` into a context with the given base. */
export function patternLayout(pattern: PatternGeometry, base: AffineTransform): PatternLayout {
  const [bx, by] = pattern.bounds,
    { xStep, yStep } = pattern;
  const [a, b, c, d] = concat(pattern.matrix, base);
  const width = Math.min(MAX_CELL, Math.max(1, Math.round(xStep * Math.hypot(a, b)))),
    height = Math.min(MAX_CELL, Math.max(1, Math.round(yStep * Math.hypot(c, d))));
  const scaleX = width / xStep,
    scaleY = height / yStep;
  const toPattern: AffineTransform = [1 / scaleX, 0, 0, -1 / scaleY, bx, by + yStep];
  return {
    width,
    height,
    cell: [scaleX, 0, 0, -scaleY, -bx * scaleX, (by + yStep) * scaleY],
    local: concat(toPattern, pattern.matrix),
  };
}

/** Points every pattern fill and stroke style at the current transform and pattern phase. */
export function placePatterns({ canvas, base, phase }: PatternTarget): void {
  const placed = [canvas.fillStyle, canvas.strokeStyle].flatMap((style) => {
    const paint = typeof style === "object" ? paints.get(style) : undefined;
    return paint ? [paint] : [];
  });
  if (!placed.length) return;
  const { a, b, c, d, e, f } = canvas.getTransform();
  const inverse = invert([a, b, c, d, e, f]);
  for (const paint of placed) {
    const device = concat(concat(paint.local, [1, 0, 0, 1, phase[0], phase[1]]), base);
    const [pa, pb, pc, pd, pe, pf] = concat(device, inverse);
    paint.pattern.setTransform({ a: pa, b: pb, c: pc, d: pd, e: pe, f: pf });
  }
}
