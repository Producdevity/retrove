import type { PointLike } from "../touch/view-data";
import { contactCenter, type GestureTracker } from "./tracker";

/** UISwipeGestureRecognizerDirection flags. */
const Direction = { Right: 1, Left: 2, Up: 4, Down: 8 } as const;
const MIN_DISTANCE = 50;
const MAX_SECONDS = 0.5;
/** How far across its direction a swipe may drift, as a share of its length. */
const MAX_DRIFT = 0.6;

/** Decides when a finger has moved far and straight enough, fast enough, to be a swipe. */
export class SwipeTracker implements GestureTracker {
  direction: number = Direction.Right;
  touches = 1;
  private readonly starts = new Map<number, PointLike>();
  private readonly points = new Map<number, PointLike>();
  private readonly down = new Set<number>();
  private startedAt = 0;
  private done = false;

  begin(id: number, point: PointLike, time: number): boolean {
    if (!this.down.size) {
      this.starts.clear();
      this.points.clear();
      this.startedAt = time;
      this.done = false;
    }
    this.down.add(id);
    this.starts.set(id, point);
    this.points.set(id, point);
    if (this.starts.size > this.touches) this.done = true;
    return false;
  }
  move(id: number, point: PointLike, time: number): boolean {
    if (!this.down.has(id)) return false;
    this.points.set(id, point);
    if (time - this.startedAt > MAX_SECONDS) this.done = true;
    if (this.done || this.starts.size !== this.touches) return false;
    for (const [finger, start] of this.starts)
      if (!this.swiped(start, this.points.get(finger) ?? start)) return false;
    this.done = true;
    return true;
  }
  end(id: number, point: PointLike, time: number): boolean {
    const recognized = this.move(id, point, time);
    this.down.delete(id);
    // A finger that lifts before the others leaves too few of them.
    this.done = true;
    return recognized;
  }
  cancel(id: number): void {
    this.down.delete(id);
    this.reset();
  }
  reset(): void {
    this.done = true;
  }
  get fingers(): readonly PointLike[] {
    return [...this.points.values()];
  }
  location() {
    return contactCenter(this.fingers);
  }
  private swiped(start: PointLike, point: PointLike): boolean {
    const x = point[0] - start[0],
      y = point[1] - start[1],
      along = Math.max(Math.abs(x), Math.abs(y)),
      across = Math.min(Math.abs(x), Math.abs(y));
    if (along < MIN_DISTANCE || across > along * MAX_DRIFT) return false;
    const horizontal = Math.abs(x) > Math.abs(y);
    const direction = horizontal
      ? x > 0
        ? Direction.Right
        : Direction.Left
      : y > 0
        ? Direction.Down
        : Direction.Up;
    return !!(this.direction & direction);
  }
}
