import { floatFromBits } from "../../abi/scalars";
import { flattenPath } from "../../../graphics/core-graphics/path-flatten";
import { validDash } from "../../../graphics/core-graphics/path-dash";
import { replay } from "../../../graphics/core-graphics/paths";
import { CoreAnimationSymbols } from "../animation/core-animation-symbols";
import { layerExtras, type StoredProperties } from "../layer-extras";
import { cssColor } from "../layer-colors";
import { installDrawingLayer, type DrawingLayerHost } from "./drawing-layer";
import type { LayerPainter, PaintHost } from "./layer-painters";
import { storedGraphic, storedNumber, storedObject, storedText } from "./layer-values";
import { trimPolylines } from "./shape-trim";

export const SHAPE_CLASS = "CAShapeLayer";
const PATH = "path";
const DEFAULT_MITER_LIMIT = 10;
const FILL_RULES: Readonly<Record<string, CanvasFillRule>> = {
  [CoreAnimationSymbols._kCAFillRuleNonZero]: "nonzero",
  [CoreAnimationSymbols._kCAFillRuleEvenOdd]: "evenodd",
};
const LINE_CAPS: Readonly<Record<string, CanvasLineCap>> = {
  [CoreAnimationSymbols._kCALineCapButt]: "butt",
  [CoreAnimationSymbols._kCALineCapRound]: "round",
  [CoreAnimationSymbols._kCALineCapSquare]: "square",
};
const LINE_JOINS: Readonly<Record<string, CanvasLineJoin>> = {
  [CoreAnimationSymbols._kCALineJoinMiter]: "miter",
  [CoreAnimationSymbols._kCALineJoinRound]: "round",
  [CoreAnimationSymbols._kCALineJoinBevel]: "bevel",
};

const PROPERTIES: StoredProperties = {
  numbers: [
    ["lineWidth", "setLineWidth:", [1]],
    ["miterLimit", "setMiterLimit:", [DEFAULT_MITER_LIMIT]],
    ["lineDashPhase", "setLineDashPhase:", [0]],
    ["strokeStart", "setStrokeStart:", [0]],
    ["strokeEnd", "setStrokeEnd:", [1]],
  ],
  texts: [
    ["fillRule", "setFillRule:", CoreAnimationSymbols._kCAFillRuleNonZero],
    ["lineCap", "setLineCap:", CoreAnimationSymbols._kCALineCapButt],
    ["lineJoin", "setLineJoin:", CoreAnimationSymbols._kCALineJoinMiter],
  ],
  objects: [["lineDashPattern", "setLineDashPattern:"]],
};

/** CAShapeLayer: stores its properties and copies the path an app sets. */
export function installShapeLayer(host: DrawingLayerHost): void {
  installDrawingLayer(host, {
    className: SHAPE_CLASS,
    properties: PROPERTIES,
    graphics: [
      ["fillColor", "setFillColor:"],
      ["strokeColor", "setStrokeColor:"],
    ],
    colors: [["fillColor", "kCGColorBlack"]],
  });
  host.method(SHAPE_CLASS, false, PATH, (self) => storedGraphic(host.view(self), PATH));
  host.method(SHAPE_CLASS, false, "setPath:", async (self, args) => {
    const state = host.view(self),
      { graphics } = layerExtras(state),
      previous = graphics.get(PATH) ?? 0;
    const quartz = host.graphics();
    const segments = args(0) ? quartz?.pathSegments(args(0)) : undefined;
    if (args(0) && !segments) throw new Error("Invalid CAShapeLayer path.");
    graphics.set(PATH, segments && quartz ? quartz.createPath(segments) : 0);
    state.needsDisplay = true;
    if (previous) await host.releaseGraphics(previous);
  });
}

async function dashPattern(host: PaintHost, array: number): Promise<number[]> {
  const lengths: number[] = [];
  for (const item of array ? host.elements(array) : [])
    lengths.push(floatFromBits(Number(await host.send(item, "floatValue"))));
  return validDash(lengths) ? lengths : [];
}

export function shapePainter(host: PaintHost): LayerPainter {
  return {
    probe: "setStrokeEnd:",
    async draw(_layer, state, context) {
      const quartz = host.graphics();
      const segments = quartz?.pathSegments(storedGraphic(state, PATH));
      if (!quartz || !segments?.length) return;
      const color = (key: string) => quartz.colors.rgba(storedGraphic(state, key));
      const [fill, stroke] = [color("fillColor"), color("strokeColor")];
      if (fill) {
        context.save();
        context.beginPath();
        replay(context, segments);
        context.fillStyle = cssColor(fill);
        context.fill(FILL_RULES[storedText(state, "fillRule", "")] ?? "nonzero");
        context.restore();
      }
      const [start, end] = [
        storedNumber(state, "strokeStart", 0),
        storedNumber(state, "strokeEnd", 1),
      ];
      const width = storedNumber(state, "lineWidth", 1);
      if (!stroke || width <= 0 || end <= start) return;
      context.save();
      context.beginPath();
      if (start > 0 || end < 1)
        for (const { points, closed } of trimPolylines(flattenPath(segments), start, end)) {
          points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
          if (closed) context.closePath();
        }
      else replay(context, segments);
      context.strokeStyle = cssColor(stroke);
      context.lineWidth = width;
      context.lineCap = LINE_CAPS[storedText(state, "lineCap", "")] ?? "butt";
      context.lineJoin = LINE_JOINS[storedText(state, "lineJoin", "")] ?? "miter";
      context.miterLimit = storedNumber(state, "miterLimit", DEFAULT_MITER_LIMIT);
      context.setLineDash(await dashPattern(host, storedObject(state, "lineDashPattern")));
      context.lineDashOffset = storedNumber(state, "lineDashPhase", 0);
      context.stroke();
      context.restore();
    },
  };
}
