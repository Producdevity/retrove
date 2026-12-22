import { replay, type Segment } from "../../../graphics/core-graphics/paths";
import { pathEdges } from "../../../graphics/core-graphics/path-geometry";
import { canvasFont } from "../../uikit/fonts";
import { cssColor } from "../../uikit/layer-colors";
import { HALF, HorizontalAlignment, VerticalAlignment } from "../constants";
import type { Box, LabelContent, ShapeContent } from "../nodes/node-state";
import { TexturePixels } from "../textures/pixels";

/** A picture of text or a path, in the node's coordinates. */
export interface Raster {
  readonly version: number;
  readonly scale: number;
  readonly pixels: TexturePixels;
  /** The area the picture covers, its padding included. */
  readonly box: Box;
}
type Canvas2D = CanvasRenderingContext2D;

const PADDING = 1;
/** The largest side of a picture in pixels. */
const MAX_SIDE = 2048;
const SCALE_STEP = Math.SQRT2;
const LABEL_ALIGNMENT: Readonly<Record<number, number>> = {
  [HorizontalAlignment.Left]: 0,
  [HorizontalAlignment.Center]: HALF,
  [HorizontalAlignment.Right]: 1,
};
const VISIBLE_GLYPHS = "white";

const isEmpty = ([, , width, height]: Readonly<Box>) => width <= 0 || height <= 0;
/** Rounds a scale up to one of a few steps, so a growing shape is not drawn again every frame. */
function steppedScale(scale: number): number {
  return SCALE_STEP ** Math.ceil(Math.log(scale) / Math.log(SCALE_STEP));
}

/** Measures and draws text and paths with a 2D canvas. */
export class Rasterizer {
  #context: Canvas2D | undefined;
  constructor(
    private readonly document: Document | undefined,
    /** Pixels per point of the screen, the resolution labels are drawn at. */
    private readonly screenScale: number,
  ) {}

  get #canvas(): Canvas2D {
    if (!this.#context) {
      const context = this.document
        ?.createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("SpriteKit text and shapes need a browser canvas");
      this.#context = context;
    }
    return this.#context;
  }

  /** The bounds of a label's glyphs around its position, with y upwards. */
  labelBox(label: LabelContent): Box {
    const { measured, version, text } = label;
    if (measured?.version === version) return [...measured.box];
    const box: Box = text ? this.#measure(label, text) : [0, 0, 0, 0];
    label.measured = { version, box };
    return [...box];
  }
  #measure({ font, fontSize, horizontal, vertical }: LabelContent, text: string): Box {
    const context = this.#canvas;
    context.font = canvasFont({ ...font, size: fontSize });
    const {
      actualBoundingBoxLeft: left,
      actualBoundingBoxRight: right,
      actualBoundingBoxAscent: ascent,
      actualBoundingBoxDescent: descent,
    } = context.measureText(text);
    const width = left + right,
      height = ascent + descent;
    const x = -width * (LABEL_ALIGNMENT[horizontal] ?? HALF);
    switch (vertical) {
      case VerticalAlignment.Center:
        return [x, -height * HALF, width, height];
      case VerticalAlignment.Top:
        return [x, -height, width, height];
      case VerticalAlignment.Bottom:
        return [x, 0, width, height];
      default:
        return [x, -descent, width, height];
    }
  }
  /** White glyphs, colored when they are drawn. */
  label(label: LabelContent): Raster | undefined {
    const { raster, version, text, font, fontSize } = label;
    if (raster?.version === version) return raster;
    raster?.pixels.dispose();
    label.raster = undefined;
    const box = this.labelBox(label);
    if (!text || isEmpty(box)) return undefined;
    return (label.raster = this.#draw(version, this.screenScale, box, (context) => {
      // The picture has y upwards like the node; glyphs are drawn with y downwards.
      context.font = canvasFont({ ...font, size: fontSize });
      context.fillStyle = VISIBLE_GLYPHS;
      const { actualBoundingBoxLeft: left, actualBoundingBoxDescent: descent } =
        context.measureText(text);
      context.translate(box[0] + left, box[1] + descent);
      context.scale(1, -1);
      context.fillText(text, 0, 0);
    }));
  }
  shape(shape: ShapeContent, scale: number): Raster | undefined {
    const { raster, version, segments, lineWidth, glowWidth } = shape;
    const stepped = steppedScale(Math.max(scale, 1 / MAX_SIDE));
    if (raster?.version === version && raster.scale === stepped) return raster;
    raster?.pixels.dispose();
    shape.raster = undefined;
    const edges = pathEdges(segments, true);
    if (!edges) return undefined;
    const outset = lineWidth * HALF + glowWidth;
    const [left, bottom, right, top] = edges;
    const box: Box = [
      left - outset,
      bottom - outset,
      right - left + outset + outset,
      top - bottom + outset + outset,
    ];
    if (isEmpty(box)) return undefined;
    shape.raster = this.#draw(version, stepped, box, (context, drawn) =>
      paintShape(context, shape, segments, drawn),
    );
    return shape.raster;
  }
  #draw(
    version: number,
    wanted: number,
    [x, y, width, height]: Box,
    paint: (context: Canvas2D, scale: number) => void,
  ): Raster {
    const scale = Math.min(wanted, (MAX_SIDE - PADDING - PADDING) / Math.max(width, height));
    const context = this.#canvas,
      { canvas } = context;
    // Setting the size also clears the canvas and its state.
    canvas.width = Math.ceil(width * scale) + PADDING + PADDING;
    canvas.height = Math.ceil(height * scale) + PADDING + PADDING;
    context.setTransform(
      scale,
      0,
      0,
      -scale,
      PADDING - x * scale,
      canvas.height - PADDING + y * scale,
    );
    paint(context, scale);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return {
      version,
      scale: wanted,
      pixels: TexturePixels.of({ width: canvas.width, height: canvas.height, rgba: data }),
      box: [x - PADDING / scale, y - PADDING / scale, canvas.width / scale, canvas.height / scale],
    };
  }
}

function paintShape(
  context: Canvas2D,
  { fill, stroke, lineWidth, glowWidth }: ShapeContent,
  segments: readonly Segment[],
  scale: number,
): void {
  const [, , , fillAlpha] = fill,
    [, , , strokeAlpha] = stroke;
  context.beginPath();
  replay(context, segments);
  if (fillAlpha > 0) {
    context.fillStyle = cssColor(fill);
    context.fill();
  }
  if (strokeAlpha <= 0 || lineWidth <= 0) return;
  context.strokeStyle = cssColor(stroke);
  context.lineWidth = lineWidth;
  if (glowWidth > 0) {
    // A canvas shadow ignores the transform, so its blur is given in pixels.
    context.shadowColor = cssColor(stroke);
    context.shadowBlur = glowWidth * scale;
  }
  context.stroke();
}
