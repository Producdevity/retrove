import type { Point, PointLike } from "../touch/view-data";

/** Follows a recognizer's fingers; each step tells whether it completed the gesture. */
export interface GestureTracker {
  touches: number;
  begin(id: number, point: PointLike, time: number): boolean;
  move(id: number, point: PointLike, time: number): boolean;
  end(id: number, point: PointLike, time: number): boolean;
  cancel(id: number): void;
  /** Ignores the fingers still down until all of them lift. */
  reset(): void;
  readonly fingers: readonly PointLike[];
  location(): Point | undefined;
}

export function contactCenter(fingers: readonly PointLike[]): Point | undefined {
  if (!fingers.length) return undefined;
  const sum = fingers.reduce<Point>((total, [x, y]) => [total[0] + x, total[1] + y], [0, 0]);
  return [sum[0] / fingers.length, sum[1] / fingers.length];
}
