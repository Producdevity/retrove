import type { RasterContext } from "../../graphics/core-graphics/bitmap-context";
import { HALF, TWICE } from "./constants";
import { radians } from "./projection";
import type { Viewport } from "./viewport";

/** The widest a square of the grid is drawn, in screen points; the narrowest is half of it. */
const SQUARE = 128;
const DARK = { ground: "rgb(60,60,62)", line: "rgb(76,76,78)" } as const;
const LIGHT = { ground: "rgb(249,245,237)", line: "rgb(233,228,218)" } as const;

/** The empty squares iOS shows where it has no map tiles; they move and grow with the map. */
export function drawGrid(canvas: RasterContext, viewport: Viewport, dark: boolean): void {
  const { width, height, center, scale, heading, rect } = viewport,
    { ground, line } = dark ? DARK : LIGHT;
  canvas.save();
  canvas.fillStyle = ground;
  canvas.fillRect(0, 0, width, height);
  canvas.translate(width * HALF, height * HALF);
  canvas.rotate(-radians(heading));
  canvas.fillStyle = line;
  const step = TWICE ** Math.floor(Math.log2(SQUARE / scale));
  const [across, down] = [rect.width * scale, rect.height * scale];
  for (let x = Math.ceil(rect.x / step) * step; x <= rect.x + rect.width; x += step)
    canvas.fillRect((x - center.x) * scale, -down * HALF, 1, down);
  for (let y = Math.ceil(rect.y / step) * step; y <= rect.y + rect.height; y += step)
    canvas.fillRect(-across * HALF, (y - center.y) * scale, across, 1);
  canvas.restore();
}
