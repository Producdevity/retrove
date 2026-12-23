import { applyToRect, invert, type AffineTransform } from "../../core-graphics/affine";
import { createRaster, type RasterContext } from "../../core-graphics/bitmap-context";
import { copyState } from "../../core-graphics/context-layers";
import { replay, type Segment } from "../../core-graphics/paths";
import { canvasMatrix } from "../../core-graphics/tracked-path";
import { cssColor } from "./color-spaces";
import type { GraphicsState, PaintStyle } from "./state";

type Draw = (canvas: RasterContext) => void;

/** Paints shapes on a canvas through the transparency, blend mode and soft mask of the state. */
export class Surface {
  constructor(
    readonly canvas: RasterContext,
    /** The alpha and blend mode that were set before the document began to draw. */
    readonly alpha = canvas.globalAlpha,
    readonly blend = canvas.globalCompositeOperation,
  ) {}
  get matrix(): AffineTransform {
    return canvasMatrix(this.canvas);
  }
  /** The visible area in user space; the whole surface, since the clip is not known. */
  get area(): [number, number, number, number] {
    const { width, height } = this.canvas.canvas;
    return applyToRect(invert(this.matrix), [0, 0, width, height]);
  }
  /** An empty surface that lies over this one. */
  layer(): RasterContext {
    const { width, height } = this.canvas.canvas,
      layer = createRaster(width, height);
    copyState(this.canvas, layer);
    return layer;
  }
  private composite(layer: RasterContext, alpha: number, state: GraphicsState): void {
    const { canvas } = this;
    if (state.mask) limit(layer, state.mask);
    canvas.save();
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    canvas.globalAlpha = alpha * this.alpha;
    canvas.globalCompositeOperation = state.blend ?? this.blend;
    canvas.drawImage(layer.canvas, 0, 0);
    canvas.restore();
  }
  /** Runs `draw` so that what it draws counts as one object. */
  grouped(alpha: number, state: GraphicsState, draw: Draw): void {
    const layer = this.layer();
    draw(layer);
    this.composite(layer, alpha, state);
  }
  /** Runs `draw` on the canvas itself unless a mask asks for a layer. */
  direct(alpha: number, state: GraphicsState, draw: Draw): void {
    if (state.mask) {
      this.grouped(alpha, state, draw);
      return;
    }
    const { canvas } = this;
    canvas.save();
    canvas.globalAlpha = alpha * this.alpha;
    canvas.globalCompositeOperation = state.blend ?? this.blend;
    draw(canvas);
    canvas.restore();
  }
  fill(segments: readonly Segment[], rule: CanvasFillRule, state: GraphicsState): void {
    this.direct(state.fillAlpha, state, (canvas) => {
      canvas.beginPath();
      replay(canvas, segments);
      if (state.fill.pattern) {
        canvas.clip(rule);
        state.fill.pattern(canvas);
      } else {
        canvas.fillStyle = cssColor(state.fill.color);
        canvas.fill(rule);
      }
    });
  }
  stroke(segments: readonly Segment[], state: GraphicsState): void {
    this.shape(state.stroke, state.strokeAlpha, state, (canvas) => {
      const [a, b, c, d] = canvasMatrix(canvas);
      const thinnest = 1 / (Math.sqrt(Math.abs(a * d - b * c)) || 1);
      canvas.lineWidth = Math.max(state.lineWidth, thinnest);
      canvas.beginPath();
      replay(canvas, segments);
      canvas.stroke();
    });
  }
  /** Draws a shape in a style; a pattern shows only where the shape is. */
  shape(style: PaintStyle, alpha: number, state: GraphicsState, draw: Draw): void {
    const colored: Draw = (canvas) => {
      canvas.fillStyle = canvas.strokeStyle = cssColor(style.color);
      draw(canvas);
    };
    const { pattern } = style;
    if (!pattern) {
      this.direct(alpha, state, colored);
      return;
    }
    this.grouped(alpha, state, (layer) => {
      pattern(layer);
      const shape = this.layer();
      draw(shape);
      limit(layer, shape);
    });
  }
}

/** Keeps of `layer` only what the alpha of `mask` lets through. */
export function limit(layer: RasterContext, mask: RasterContext): void {
  layer.save();
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.globalAlpha = 1;
  layer.globalCompositeOperation = "destination-in";
  layer.drawImage(mask.canvas, 0, 0);
  layer.restore();
}
