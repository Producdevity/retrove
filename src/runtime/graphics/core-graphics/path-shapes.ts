import type { Segment } from "./paths";

const HALF = 2;
/** Control-point distance for a quarter-circle cubic Bézier. */
const KAPPA = 0.5522847498;
const Rect = { X: 0, Y: 1, Width: 2, Height: 3 } as const;

/** A closed ellipse inside [x, y, width, height], starting at its right-most point. */
export function ellipse(rect: readonly number[]): Segment[] {
  const rx = (rect[Rect.Width] ?? 0) / HALF,
    ry = (rect[Rect.Height] ?? 0) / HALF,
    cx = (rect[Rect.X] ?? 0) + rx,
    cy = (rect[Rect.Y] ?? 0) + ry;
  const kx = rx * KAPPA,
    ky = ry * KAPPA;
  return [
    { op: "move", to: [cx + rx, cy] },
    { op: "curve", first: [cx + rx, cy + ky], second: [cx + kx, cy + ry], to: [cx, cy + ry] },
    { op: "curve", first: [cx - kx, cy + ry], second: [cx - rx, cy + ky], to: [cx - rx, cy] },
    { op: "curve", first: [cx - rx, cy - ky], second: [cx - kx, cy - ry], to: [cx, cy - ry] },
    { op: "curve", first: [cx + kx, cy - ry], second: [cx + rx, cy - ky], to: [cx + rx, cy] },
    { op: "close" },
  ];
}

export function rectangle([x = 0, y = 0, width = 0, height = 0]: readonly number[]): Segment[] {
  return [
    { op: "move", to: [x, y] },
    { op: "line", to: [x + width, y] },
    { op: "line", to: [x + width, y + height] },
    { op: "line", to: [x, y + height] },
    { op: "close" },
  ];
}

/** A rectangle with elliptical corners of `cornerWidth` by `cornerHeight`, clamped to half a side. */
export function roundedRectangle([
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  cornerWidth = 0,
  cornerHeight = 0,
]: readonly number[]): Segment[] {
  const left = Math.min(x, x + width),
    top = Math.min(y, y + height),
    right = Math.max(x, x + width),
    bottom = Math.max(y, y + height);
  const cw = Math.max(0, Math.min(cornerWidth, (right - left) / HALF)),
    ch = Math.max(0, Math.min(cornerHeight, (bottom - top) / HALF));
  if (!cw || !ch) return rectangle([left, top, right - left, bottom - top]);
  const kw = cw * KAPPA,
    kh = ch * KAPPA;
  return [
    { op: "move", to: [left + cw, top] },
    { op: "line", to: [right - cw, top] },
    {
      op: "curve",
      first: [right - cw + kw, top],
      second: [right, top + ch - kh],
      to: [right, top + ch],
    },
    { op: "line", to: [right, bottom - ch] },
    {
      op: "curve",
      first: [right, bottom - ch + kh],
      second: [right - cw + kw, bottom],
      to: [right - cw, bottom],
    },
    { op: "line", to: [left + cw, bottom] },
    {
      op: "curve",
      first: [left + cw - kw, bottom],
      second: [left, bottom - ch + kh],
      to: [left, bottom - ch],
    },
    { op: "line", to: [left, top + ch] },
    {
      op: "curve",
      first: [left, top + ch - kh],
      second: [left + cw - kw, top],
      to: [left + cw, top],
    },
    { op: "close" },
  ];
}
