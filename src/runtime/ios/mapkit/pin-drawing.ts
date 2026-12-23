import { TWICE } from "./constants";

/** The view of a pin, whose point is 8 points from its left side and 3 from its bottom. */
export const PIN_SIZE = { width: 32, height: 39 } as const;
export const PIN_CENTER_OFFSET = { x: 8, y: -16 } as const;
export const PIN_CALLOUT_OFFSET = { x: -8, y: 0 } as const;
/** MKPinAnnotationColor: red, green and purple, each with its light and dark shade. */
const COLORS = [
  ["rgb(255,122,113)", "rgb(205,38,30)"],
  ["rgb(134,226,122)", "rgb(42,146,34)"],
  ["rgb(206,146,240)", "rgb(124,48,176)"],
] as const;
const METAL = "rgb(120,120,124)";
const SHADOW = "rgba(0,0,0,0.25)";
const SHINE = "rgba(255,255,255,0.7)";
const Tip = { x: 8, y: 35.5 } as const;
const Head = { x: 8, y: 8.5, radius: 7 } as const;
const NEEDLE_WIDTH = 2;
const Shadow = { x: 11, y: 34.5, across: 5, down: 1.8 } as const;
const Shine = { x: 5.5, y: 6, radius: 1.8 } as const;
const SHADOW_ANGLE = -0.3;

/** Draws a pin with its point where the annotation is. */
export function drawPin(canvas: CanvasRenderingContext2D, color: number): void {
  const [light, dark] = COLORS[color] ?? COLORS[0];
  const turn = Math.PI * TWICE;
  const disk = (x: number, y: number, radius: number, style: string | CanvasGradient): void => {
    canvas.beginPath();
    canvas.arc(x, y, radius, 0, turn);
    canvas.fillStyle = style;
    canvas.fill();
  };
  canvas.beginPath();
  canvas.ellipse(Shadow.x, Shadow.y, Shadow.across, Shadow.down, SHADOW_ANGLE, 0, turn);
  canvas.fillStyle = SHADOW;
  canvas.fill();
  canvas.beginPath();
  canvas.moveTo(Tip.x - NEEDLE_WIDTH / TWICE, Head.y);
  canvas.lineTo(Tip.x + NEEDLE_WIDTH / TWICE, Head.y);
  canvas.lineTo(Tip.x, Tip.y);
  canvas.closePath();
  canvas.fillStyle = METAL;
  canvas.fill();
  const shade = canvas.createRadialGradient(Shine.x, Shine.y, 0, Head.x, Head.y, Head.radius);
  shade.addColorStop(0, light);
  shade.addColorStop(1, dark);
  disk(Head.x, Head.y, Head.radius, shade);
  disk(Shine.x, Shine.y, Shine.radius, SHINE);
}
