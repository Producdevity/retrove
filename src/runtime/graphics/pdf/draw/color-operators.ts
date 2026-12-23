import { concat } from "../../core-graphics/affine";
import type { RasterContext } from "../../core-graphics/bitmap-context";
import { fieldsOf, type PdfObject } from "../file/objects";
import { CMYK, colorSpace, GRAY, RGB, type ColorSpace, type Rgb } from "./color-spaces";
import { matrixOf } from "./functions";
import { operandName, operandNumbers, type Handler, type Painter } from "./painter";
import { paintShading } from "./shadings";
import { INITIAL_STATE, type PaintStyle } from "./state";
import { Surface } from "./surface";
import { paintTiles } from "./tiles";

const Kind = { Tiling: 1, Shading: 2 } as const;
const UNCOLORED = 2;

type Side = "fill" | "stroke";
function setStyle(painter: Painter, side: Side, style: PaintStyle): void {
  if (painter.setting.colored) painter.set(side === "fill" ? { fill: style } : { stroke: style });
}
const plain =
  (side: Side, space: ColorSpace): Handler =>
  (painter, operands) =>
    setStyle(painter, side, { space, color: space.rgb(operandNumbers(operands)) });
const chooseSpace =
  (side: Side): Handler =>
  (painter, operands) => {
    const space = colorSpace(painter.scene.document, painter.resources, operands.at(-1)) ?? GRAY;
    setStyle(painter, side, { space, color: space.rgb(space.initial) });
  };
const chooseColor =
  (side: Side): Handler =>
  (painter, operands) => {
    const { space } = painter.state[side],
      values = operandNumbers(operands),
      name = operandName(operands);
    if (name === undefined) {
      setStyle(painter, side, { space, color: space.rgb(values) });
      return;
    }
    const pattern = painter.resource("Pattern", name),
      color = (space.pattern?.under ?? GRAY).rgb(values);
    setStyle(painter, side, {
      ...{ space, color },
      pattern: (canvas) => paintPattern(painter, canvas, pattern, color),
    });
  };

/** Fills the clip of a canvas with a tiling or shading pattern of the content `painter` runs. */
function paintPattern(
  painter: Painter,
  canvas: RasterContext,
  object: PdfObject | undefined,
  color: Rgb,
): void {
  const { scene, resources, base } = painter,
    { document } = scene,
    pattern: PdfObject = document.resolve(object),
    fields = fieldsOf(document, pattern);
  if (!fields) return;
  const matrix = concat(matrixOf(document, fields.get("Matrix")), base);
  if (fields.number("PatternType") === Kind.Shading) {
    const shading = fields.entry("Shading");
    if (!shading) return;
    canvas.save();
    canvas.setTransform(...matrix);
    paintShading(canvas, document, shading, resources, true);
    canvas.restore();
    return;
  }
  if (pattern.kind !== "stream") return;
  const [left = 0, bottom = 0, right = 0, top = 0] = fields.numbers("BBox") ?? [];
  const uncolored = fields.number("PaintType") === UNCOLORED,
    paint: PaintStyle = uncolored ? { space: GRAY, color } : INITIAL_STATE.fill;
  const grid = {
    matrix,
    box: [left, bottom, right - left, top - bottom] as const,
    stepX: fields.number("XStep") ?? right - left,
    stepY: fields.number("YStep") ?? top - bottom,
  };
  paintTiles(canvas, grid, (cell) =>
    painter.nested(scene.streamOperations(pattern), {
      state: { ...INITIAL_STATE, fill: paint, stroke: paint },
      surface: new Surface(cell),
      resources: fields.fields("Resources") ?? resources,
      colored: painter.setting.colored && !uncolored,
    }),
  );
}

export const COLOR_OPERATORS: readonly (readonly [string, Handler])[] = [
  ["g", plain("fill", GRAY)],
  ["G", plain("stroke", GRAY)],
  ["rg", plain("fill", RGB)],
  ["RG", plain("stroke", RGB)],
  ["k", plain("fill", CMYK)],
  ["K", plain("stroke", CMYK)],
  ["cs", chooseSpace("fill")],
  ["CS", chooseSpace("stroke")],
  ["sc", chooseColor("fill")],
  ["SC", chooseColor("stroke")],
  ["scn", chooseColor("fill")],
  ["SCN", chooseColor("stroke")],
];
