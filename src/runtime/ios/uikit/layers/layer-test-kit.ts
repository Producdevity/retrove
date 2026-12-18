import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import type { Segment } from "../../../graphics/core-graphics/paths";
import { layerExtras } from "../layer-extras";
import { createViewData, type ViewData } from "../touch/view-data";
import type { PaintHost } from "./layer-painters";
import { isContext, PixelCanvas } from "./pixel-canvas";

const SPRITE_SIDE = 2;
const CHANNELS = 4;
const ALPHA = 3;
const OPAQUE = 255;
export const CANVAS_SIDE = 40;
export const RED: RGBA = [1, 0, 0, 1];
export const BLUE: RGBA = [0, 0, 1, 1];
export const GREEN: RGBA = [0, 1, 0, 1];
export const WHITE: RGBA = [1, 1, 1, 1];
export const PATH = 1;
export const FILL = 2;
export const STROKE = 3;
export const STRING = 4;
export const FOREGROUND = 5;
export const INSTANCE_COLOR = 6;
export const CELLS = 7;
export const CELL = 8;
export const SPRITE = 9;

export function rectangle(x: number, y: number, width: number, height: number): Segment[] {
  return [
    { op: "move", to: [x, y] },
    { op: "line", to: [x + width, y] },
    { op: "line", to: [x + width, y + height] },
    { op: "line", to: [x, y + height] },
    { op: "close" },
  ];
}
export function line(from: [number, number], to: [number, number]): Segment[] {
  return [
    { op: "move", to: from },
    { op: "line", to },
  ];
}

export interface Fixture {
  readonly host: PaintHost;
  readonly paths: Map<number, Segment[]>;
  readonly colors: Map<number, RGBA>;
  readonly strings: Map<number, string>;
  readonly arrays: Map<number, number[]>;
  clock: number;
}
export function fixture(): Fixture {
  const paths = new Map<number, Segment[]>();
  const colors = new Map<number, RGBA>([
    [FILL, RED],
    [STROKE, BLUE],
    [FOREGROUND, GREEN],
    [INSTANCE_COLOR, WHITE],
  ]);
  const strings = new Map<number, string>();
  const arrays = new Map<number, number[]>();
  const sprite = {
    width: SPRITE_SIDE,
    height: SPRITE_SIDE,
    rgba: new Uint8ClampedArray(SPRITE_SIDE * SPRITE_SIDE * CHANNELS).fill(OPAQUE),
  };
  const state: Fixture = {
    paths,
    colors,
    strings,
    arrays,
    clock: 0,
    host: {
      graphics: () => ({
        pathSegments: (pointer) => paths.get(pointer),
        createPath: () => 0,
        pixels: (pointer) => (pointer === SPRITE ? sprite : null),
        colors: { rgba: (pointer) => colors.get(pointer) },
      }),
      send: () => Promise.resolve(0),
      elements: (array) => arrays.get(array) ?? [],
      text: (pointer) => strings.get(pointer) ?? "",
      now: () => state.clock,
    },
  };
  return state;
}
export function layerState(
  bounds: [number, number, number, number],
  numbers: Record<string, number[]> = {},
  graphics: Record<string, number> = {},
  texts: Record<string, string> = {},
): ViewData {
  const state = createViewData(false);
  state.bounds = bounds;
  const extras = layerExtras(state);
  for (const [key, value] of Object.entries(numbers)) extras.numbers.set(key, value);
  for (const [key, value] of Object.entries(graphics)) extras.graphics.set(key, value);
  for (const [key, value] of Object.entries(texts)) extras.texts.set(key, value);
  return state;
}
export function canvas(
  width = CANVAS_SIDE,
  height = CANVAS_SIDE,
): [PixelCanvas, CanvasRenderingContext2D] {
  const pixels = new PixelCanvas(width, height);
  if (!isContext(pixels)) throw new Error("PixelCanvas is not a context");
  return [pixels, pixels];
}
export const painted = (pixels: PixelCanvas): number => {
  let count = 0;
  for (let at = ALPHA; at < pixels.data.length; at += CHANNELS)
    if ((pixels.data[at] ?? 0) > 0) count++;
  return count;
};
