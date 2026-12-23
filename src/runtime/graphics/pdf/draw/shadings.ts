import type { RasterContext } from "../../core-graphics/bitmap-context";
import { userCorners, type Stop } from "../../core-graphics/gradients";
import { drawShading, type ShadingObject } from "../../core-graphics/shading";
import type { PdfDocument } from "../file/document";
import { fieldsOf, type Fields, type PdfObject } from "../file/objects";
import { colorSpace, cssColor, GRAY, type ColorSpace } from "./color-spaces";
import { paintFunctionShading } from "./function-shading";
import { createFunctions } from "./functions";

const Kind = { Function: 1, Axial: 2, Radial: 3 } as const;
const SAMPLES = 256;
const RADIAL_NUMBERS = 6;
const AXIAL_NUMBERS = 4;

function sampledStops(
  document: PdfDocument,
  fields: Fields,
  space: ColorSpace,
): Stop[] | undefined {
  const source = fields.entry("Function"),
    convert = source && createFunctions(document, source);
  if (!convert) return undefined;
  const [from = 0, to = 1] = fields.numbers("Domain") ?? [];
  return Array.from({ length: SAMPLES + 1 }, (_, index) => {
    const offset = index / SAMPLES;
    return [offset, cssColor(space.rgb(convert([from + (to - from) * offset])))];
  });
}
function geometry(fields: Fields): ShadingObject | undefined {
  const radial = fields.number("ShadingType") === Kind.Radial,
    numbers = fields.numbers("Coords");
  if (numbers?.length !== (radial ? RADIAL_NUMBERS : AXIAL_NUMBERS)) return undefined;
  const [extendStart, extendEnd] = (fields.array("Extend") ?? []).map(
    (item) => item.kind === "boolean" && item.value,
  );
  const [x0 = 0, y0 = 0, third = 0, fourth = 0, y1 = 0, r1 = 0] = numbers;
  return {
    ...{ space: 0, fn: 0, radial },
    start: [x0, y0],
    end: radial ? [fourth, y1] : [third, fourth],
    startRadius: radial ? third : 0,
    endRadius: radial ? r1 : 0,
    extendStart: extendStart ?? false,
    extendEnd: extendEnd ?? false,
  };
}

/** Paints a shading over the whole clip. Mesh shadings are left out. */
export function paintShading(
  canvas: RasterContext,
  document: PdfDocument,
  object: PdfObject,
  resources: Fields,
  background: boolean,
): void {
  const fields = fieldsOf(document, object);
  if (!fields) return;
  const space = colorSpace(document, resources, fields.entry("ColorSpace", "CS")) ?? GRAY,
    behind = background ? fields.numbers("Background") : undefined;
  canvas.save();
  if (behind) {
    canvas.fillStyle = cssColor(space.rgb(behind));
    canvas.beginPath();
    userCorners(canvas).forEach(([x, y], index) =>
      index ? canvas.lineTo(x, y) : canvas.moveTo(x, y),
    );
    canvas.fill();
  }
  const [left, bottom, right = 0, top = 0] = fields.numbers("BBox") ?? [];
  if (left !== undefined && bottom !== undefined) {
    canvas.beginPath();
    canvas.rect(left, bottom, right - left, top - bottom);
    canvas.clip();
  }
  const kind = fields.number("ShadingType");
  if (kind === Kind.Function) paintFunctionShading(canvas, document, fields, space);
  else if (kind === Kind.Axial || kind === Kind.Radial) {
    const shape = geometry(fields),
      stops = shape && sampledStops(document, fields, space);
    if (shape && stops) drawShading(canvas, shape, stops);
  }
  canvas.restore();
}
