import { applyToPoint, applyToRect, concat, invert, type AffineTransform } from "./affine";
import type { Imports } from "./context-calls";
import { mapped, type Segment } from "./paths";
import { floatWords, type ContextObject, type QuartzObjects } from "./quartz-objects";
import { storeFloats } from "./struct-store";
import { canvasMatrix } from "./tracked-path";

const POINT_FLOATS = 2;
const RECT_FLOATS = 4;
const IDENTITY: AffineTransform = [1, 0, 0, 1, 0, 0];
/** Struct results return through r0, so the context comes second. */
export const Stret = { Destination: 0, Context: 1, Value: 2 } as const;
type Args = (index: number) => number;

/** User space to CG device space, which is y-up from the bottom-left of the surface. */
export function userToDevice(object: ContextObject): AffineTransform {
  return concat(canvasMatrix(object.canvas), [1, 0, 0, -1, 0, object.canvas.canvas.height]);
}

/** The path as the user sees it: canvas-pixel segments mapped through the inverse CTM. */
export function userPath(object: ContextObject): Segment[] {
  const inverse = invert(canvasMatrix(object.canvas));
  return object.path.map((segment) => mapped(segment, ([x, y]) => applyToPoint(inverse, x, y), 1));
}

const converters = {
  point: (matrix: AffineTransform, [x = 0, y = 0]: readonly number[]) => applyToPoint(matrix, x, y),
  size: ([a, b, c, d]: AffineTransform, [width = 0, height = 0]: readonly number[]) => [
    a * width + c * height,
    b * width + d * height,
  ],
  rect: (matrix: AffineTransform, [x = 0, y = 0, width = 0, height = 0]: readonly number[]) =>
    applyToRect(matrix, [x, y, width, height]),
};

/** CGContextGetCTM and the Convert{Point,Size,Rect}{To,From}{Device,User}Space family. */
export function contextSpaceImports(objects: QuartzObjects): Imports {
  const store = (destination: number, values: readonly number[]) =>
    storeFloats(objects.cpu, destination, values);
  const transform = (a: Args): AffineTransform => {
    const object = objects.context(a(Stret.Context));
    return object ? userToDevice(object) : IDENTITY;
  };
  const convert =
    (kind: keyof typeof converters, toDevice: boolean, count: number): Imports[string] =>
    (a) => {
      const matrix = transform(a);
      return store(
        a(Stret.Destination),
        converters[kind](toDevice ? matrix : invert(matrix), floatWords(a, Stret.Value, count)),
      );
    };
  return {
    _CGContextGetCTM: (a) => store(a(Stret.Destination), transform(a)),
    _CGContextGetUserSpaceToDeviceSpaceTransform: (a) => store(a(Stret.Destination), transform(a)),
    _CGContextConvertPointToDeviceSpace: convert("point", true, POINT_FLOATS),
    _CGContextConvertPointToUserSpace: convert("point", false, POINT_FLOATS),
    _CGContextConvertSizeToDeviceSpace: convert("size", true, POINT_FLOATS),
    _CGContextConvertSizeToUserSpace: convert("size", false, POINT_FLOATS),
    _CGContextConvertRectToDeviceSpace: convert("rect", true, RECT_FLOATS),
    _CGContextConvertRectToUserSpace: convert("rect", false, RECT_FLOATS),
  };
}
