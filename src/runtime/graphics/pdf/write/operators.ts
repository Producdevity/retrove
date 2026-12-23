import type { AffineTransform } from "../../core-graphics/affine";
import type { RasterImage } from "../../core-graphics/bitmap-context";
import { resolved } from "../../core-graphics/path-geometry";
import type { Point, Segment } from "../../core-graphics/paths";
import { numberText } from "./objects";

const CHANNELS = 4;
const ALPHA = 3;
const CHANNEL_MAXIMUM = 255;
const HEX = 16;
/** How far the control points of a cubic curve are towards the one of a quadratic curve. */
const TOWARDS = 0.666_666_666_7;
const HEX_COLOR =
  /^#(?<red>\p{Hex_Digit}{1,2})(?<green>\p{Hex_Digit}{1,2})(?<blue>\p{Hex_Digit}{1,2})$/u;

const place = (point: Point) => point.map(numberText).join(" ");
const towards = (from: Point, to: Point): Point => [
  from[0] + (to[0] - from[0]) * TOWARDS,
  from[1] + (to[1] - from[1]) * TOWARDS,
];

/** The operators that build a path; empty for a path without points. */
export function pathOperators(segments: readonly Segment[]): string {
  const operators: string[] = [];
  let at: Point = [0, 0],
    start = at,
    open = false;
  for (const segment of resolved(segments)) {
    if (segment.op === "close") {
      if (open) operators.push("h");
      at = start;
      continue;
    }
    if (segment.op === "arcTo") continue;
    if (segment.op === "move" || !open) {
      const first = segment.op === "move" ? segment.to : at;
      operators.push(`${place(first)} m`);
      start = at = first;
      open = true;
    }
    if (segment.op === "line") operators.push(`${place(segment.to)} l`);
    else if (segment.op === "curve")
      operators.push(`${place(segment.first)} ${place(segment.second)} ${place(segment.to)} c`);
    else if (segment.op === "quad")
      operators.push(
        `${place(towards(at, segment.control))} ${place(towards(segment.to, segment.control))} ${place(segment.to)} c`,
      );
    at = segment.to;
  }
  return operators.join("\n");
}
export const matrixOperator = (matrix: AffineTransform): string =>
  `${matrix.map(numberText).join(" ")} cm`;

export interface PlainColor {
  /** The operands of rg and RG. */
  readonly operands: string;
  readonly alpha: number;
}
/** A color as canvas gives it back: `#rrggbb` or `rgba(…)`. */
export function canvasColor(style: string): PlainColor | undefined {
  const hex = HEX_COLOR.exec(style)?.groups;
  const channels = hex
    ? [hex.red, hex.green, hex.blue].map((digits = "") =>
        parseInt(digits.length > 1 ? digits : digits + digits, HEX),
      )
    : style.startsWith("rgb")
      ? (style.match(/[\d.]+(?:e-?\d+)?/gu)?.map(Number) ?? [])
      : [];
  const [red, green, blue, alpha = 1] = channels;
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  return {
    operands: [red, green, blue].map((value) => numberText(value / CHANNEL_MAXIMUM)).join(" "),
    alpha,
  };
}

/** The box around the pixels that are not clear, as x, y, width and height. */
export function visiblePart({
  width,
  height,
  rgba,
}: RasterImage): [number, number, number, number] | undefined {
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      if (!rgba[(row * width + column) * CHANNELS + ALPHA]) continue;
      left = Math.min(left, column);
      right = Math.max(right, column + 1);
      top = Math.min(top, row);
      bottom = row + 1;
    }
  return bottom ? [left, top, right - left, bottom - top] : undefined;
}
