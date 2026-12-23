import { applyToRect, concat, invert, type AffineTransform } from "../../core-graphics/affine";
import { createRaster, type RasterContext } from "../../core-graphics/bitmap-context";

/** Up to this many tiles are drawn one by one, which keeps them sharp. */
const MAX_DRAWN_TILES = 64;
const MAX_CELL = 2048;
export interface TileGrid {
  readonly matrix: AffineTransform;
  readonly box: readonly [number, number, number, number];
  readonly stepX: number;
  readonly stepY: number;
}

const covered = (low: number, high: number, start: number, end: number, step: number) => {
  // The tiles whose box [start, end] moved by a number of steps touches [low, high].
  const first = Math.floor((low - end) / step),
    last = Math.ceil((high - start) / step);
  return [first, last] as const;
};
/** Covers the canvas with copies of a cell, which `draw` paints with the grid's own matrix set. */
export function paintTiles(
  canvas: RasterContext,
  grid: TileGrid,
  draw: (canvas: RasterContext) => void,
): void {
  const { matrix, box } = grid,
    stepX = Math.abs(grid.stepX),
    stepY = Math.abs(grid.stepY);
  const [left, bottom, width, height] = box;
  if (!(stepX > 0) || !(stepY > 0) || !(width > 0) || !(height > 0)) return;
  const { width: across, height: down } = canvas.canvas;
  const [x, y, wide, high] = applyToRect(invert(matrix), [0, 0, across, down]);
  const [firstX, lastX] = covered(x, x + wide, left, left + width, stepX),
    [firstY, lastY] = covered(y, y + high, bottom, bottom + height, stepY);
  const cell = (target: RasterContext, transform: AffineTransform) => {
    target.save();
    target.setTransform(...transform);
    target.beginPath();
    target.rect(left, bottom, width, height);
    target.clip();
    draw(target);
    target.restore();
  };
  if ((lastX - firstX + 1) * (lastY - firstY + 1) <= MAX_DRAWN_TILES) {
    for (let row = firstY; row <= lastY; row++)
      for (let column = firstX; column <= lastX; column++)
        cell(canvas, concat([1, 0, 0, 1, column * stepX, row * stepY], matrix));
    return;
  }
  const [a, b, c, d] = matrix;
  const pixels = (length: number) => Math.min(MAX_CELL, Math.max(1, Math.ceil(length)));
  const tile = createRaster(pixels(stepX * Math.hypot(a, b)), pixels(stepY * Math.hypot(c, d)));
  const scaleX = tile.canvas.width / stepX,
    scaleY = tile.canvas.height / stepY;
  cell(tile, [scaleX, 0, 0, scaleY, -left * scaleX, -bottom * scaleY]);
  const pattern = canvas.createPattern(tile.canvas, "repeat");
  if (!pattern) return;
  canvas.save();
  canvas.setTransform(...concat([1 / scaleX, 0, 0, 1 / scaleY, left, bottom], matrix));
  canvas.fillStyle = pattern;
  canvas.fillRect((x - left) * scaleX, (y - bottom) * scaleY, wide * scaleX, high * scaleY);
  canvas.restore();
}
