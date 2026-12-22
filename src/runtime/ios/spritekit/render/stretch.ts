import type { SpriteContent } from "../nodes/node-state";

/** A part of a sprite: where it lies in points from the bottom left, and what it shows. */
export interface Piece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The part of the texture's image in unit coordinates. */
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}
/** A band of a sprite along one axis: its start and end in the sprite and in the texture. */
type Band = readonly [number, number, number, number];

/** The fixed start, the stretched middle and the fixed end of one axis. */
function bands(size: number, natural: number, from: number, length: number): Band[] {
  const start = from * natural,
    end = size - (1 - from - length) * natural,
    middle = from + length;
  const all: Band[] = [
    [0, start, 0, from],
    [start, end, from, middle],
    [end, size, middle, 1],
  ];
  return all.filter(([, , low, high]) => high > low);
}
/** Whether a sprite stretches evenly, as most do. */
export const stretchesEvenly = ({ center: [x, y, width, height] }: SpriteContent): boolean =>
  x === 0 && y === 0 && width === 1 && height === 1;

/** Splits a sprite whose center rectangle is not the whole texture into up to nine parts. */
export function stretchedPieces(
  { width, height, center: [x, y, w, h] }: SpriteContent,
  image: { readonly width: number; readonly height: number },
): Piece[] {
  const columns = bands(width, image.width, x, w);
  return bands(height, image.height, y, h).flatMap(([y0, y1, fromY, toY]) =>
    columns.map(([x0, x1, fromX, toX]) => ({ x0, y0, x1, y1, fromX, fromY, toX, toY })),
  );
}
