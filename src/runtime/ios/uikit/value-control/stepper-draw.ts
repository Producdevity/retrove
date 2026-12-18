import { GeometryField } from "../../abi/scalars";
import { Slider } from "./model";

const Paint = { Tint: "rgb(0,122,255)", Pressed: "rgba(0,122,255,0.15)" } as const;
const RADIUS = 5;
const GLYPH = 6;
const DISABLED_ALPHA = 0.5;
export type Side = "decrement" | "increment";

export function drawStepper(
  context: CanvasRenderingContext2D,
  bounds: readonly number[],
  pressed: Side | undefined,
  enabled: boolean,
  tint: string | undefined,
): void {
  const x = bounds[GeometryField.X] ?? 0,
    y = bounds[GeometryField.Y] ?? 0,
    width = bounds[GeometryField.Width] ?? 0,
    height = bounds[GeometryField.Height] ?? 0,
    middle = x + width * Slider.Half,
    centre = y + height * Slider.Half,
    color = tint ?? Paint.Tint;
  context.save();
  if (!enabled) context.globalAlpha = DISABLED_ALPHA;
  context.beginPath();
  context.roundRect(x + Slider.Half, y + Slider.Half, width - 1, height - 1, RADIUS);
  context.clip();
  if (pressed) {
    context.fillStyle = Paint.Pressed;
    context.fillRect(pressed === "decrement" ? x : middle, y, width * Slider.Half, height);
  }
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.stroke();
  context.beginPath();
  context.moveTo(middle, y);
  context.lineTo(middle, y + height);
  const left = x + width * Slider.Half * Slider.Half,
    right = middle + width * Slider.Half * Slider.Half;
  context.moveTo(left - GLYPH, centre);
  context.lineTo(left + GLYPH, centre);
  context.moveTo(right - GLYPH, centre);
  context.lineTo(right + GLYPH, centre);
  context.moveTo(right, centre - GLYPH);
  context.lineTo(right, centre + GLYPH);
  context.stroke();
  context.restore();
}
