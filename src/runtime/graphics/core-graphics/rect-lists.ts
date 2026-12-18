import type { Edges } from "./path-geometry";

export const RECT_FLOATS = 4;
export type Rect = readonly [x: number, y: number, width: number, height: number];

/** Splits a flat float list into rectangles, dropping a trailing partial one. */
export function rectChunks(values: readonly number[]): Rect[] {
  const rects: Rect[] = [];
  for (let index = 0; index + RECT_FLOATS <= values.length; index += RECT_FLOATS) {
    const [x = 0, y = 0, width = 0, height = 0] = values.slice(index, index + RECT_FLOATS);
    rects.push([x, y, width, height]);
  }
  return rects;
}

/** The smallest box around all of the boxes, or undefined for none. */
export function unionEdges(boxes: readonly Edges[]): Edges | undefined {
  return boxes.reduce<Edges | undefined>((total, box) => {
    if (!total) return box;
    const [left, top, right, bottom] = total;
    const [boxLeft, boxTop, boxRight, boxBottom] = box;
    return [
      Math.min(left, boxLeft),
      Math.min(top, boxTop),
      Math.max(right, boxRight),
      Math.max(bottom, boxBottom),
    ];
  }, undefined);
}
