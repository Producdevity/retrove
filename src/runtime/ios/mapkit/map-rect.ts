import { TWICE } from "./constants";
import { WORLD, type MapPoint, type MapRect } from "./projection";

/** MKMapRectNull. */
export const NULL_RECT: MapRect = { x: Infinity, y: Infinity, width: 0, height: 0 };
/** CGRectEdge. */
const Edge = { MinX: 0, MinY: 1, MaxX: 2 } as const;

export const isNull = ({ x, y }: MapRect): boolean => x === Infinity || y === Infinity;
const right = ({ x, width }: MapRect): number => x + width;
const bottom = ({ y, height }: MapRect): number => y + height;

export function union(first: MapRect, second: MapRect): MapRect {
  if (isNull(first)) return second;
  if (isNull(second)) return first;
  const x = Math.min(first.x, second.x),
    y = Math.min(first.y, second.y);
  return {
    x,
    y,
    width: Math.max(right(first), right(second)) - x,
    height: Math.max(bottom(first), bottom(second)) - y,
  };
}
export function intersects(first: MapRect, second: MapRect): boolean {
  return (
    !isNull(first) &&
    !isNull(second) &&
    first.x < right(second) &&
    second.x < right(first) &&
    first.y < bottom(second) &&
    second.y < bottom(first)
  );
}
export function intersection(first: MapRect, second: MapRect): MapRect {
  if (!intersects(first, second)) return NULL_RECT;
  const x = Math.max(first.x, second.x),
    y = Math.max(first.y, second.y);
  return {
    x,
    y,
    width: Math.min(right(first), right(second)) - x,
    height: Math.min(bottom(first), bottom(second)) - y,
  };
}
/** Moves each side in by the distances; a rectangle that has none left is null. */
export function inset(rect: MapRect, dx: number, dy: number): MapRect {
  const width = rect.width - TWICE * dx,
    height = rect.height - TWICE * dy;
  return width < 0 || height < 0 ? NULL_RECT : { x: rect.x + dx, y: rect.y + dy, width, height };
}
export const offset = (rect: MapRect, dx: number, dy: number): MapRect => ({
  ...rect,
  x: rect.x + dx,
  y: rect.y + dy,
});
export const containsPoint = (rect: MapRect, { x, y }: MapPoint): boolean =>
  x >= rect.x && x < right(rect) && y >= rect.y && y < bottom(rect);
export const containsRect = (outer: MapRect, inner: MapRect): boolean =>
  !isNull(inner) &&
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  right(inner) <= right(outer) &&
  bottom(inner) <= bottom(outer);

/** Cuts a rectangle at a distance from one of its edges into the slice there and the rest. */
export function divide(rect: MapRect, amount: number, edge: number): [MapRect, MapRect] {
  const horizontal = edge === Edge.MinX || edge === Edge.MaxX;
  const length = horizontal ? rect.width : rect.height;
  const cut = Math.min(length, Math.max(0, amount));
  const near = edge === Edge.MinX || edge === Edge.MinY;
  const at = near ? cut : length - cut;
  const first = horizontal ? { ...rect, width: at } : { ...rect, height: at };
  const second = horizontal
    ? { ...rect, x: rect.x + at, width: length - at }
    : { ...rect, y: rect.y + at, height: length - at };
  return near ? [first, second] : [second, first];
}

export const spansMeridian = (rect: MapRect): boolean => rect.x < 0 || right(rect) > WORLD;
/** MKMapRectRemainder: the part past the 180th meridian, where it lies on the other side. */
export function remainder(rect: MapRect): MapRect {
  if (isNull(rect) || !spansMeridian(rect)) return NULL_RECT;
  return rect.x < 0
    ? { ...rect, x: rect.x + WORLD, width: Math.min(rect.width, -rect.x) }
    : { ...rect, x: Math.max(rect.x, WORLD) - WORLD, width: right(rect) - Math.max(rect.x, WORLD) };
}
/** The smallest rectangle around the points, or the null one without any. */
export function bounding(points: readonly MapPoint[]): MapRect {
  return points.reduce<MapRect>(
    (rect, { x, y }) => union(rect, { x, y, width: 0, height: 0 }),
    NULL_RECT,
  );
}
