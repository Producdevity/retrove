import type { Point, PointLike } from "../touch/view-data";

const MAX_TAP_SECONDS = 0.75;
const MAX_INTERVAL_SECONDS = 0.35;
const MAX_MOVEMENT = 45;

interface Contact {
  readonly start: PointLike;
  point: PointLike;
}
function distance(a: PointLike, b: PointLike): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Decides when a sequence of touches makes up the required number of taps. */
export class TapTracker {
  taps = 1;
  touches = 1;
  /** Every finger of the current or latest tap, including lifted ones. */
  private readonly contacts = new Map<number, Contact>();
  private readonly down = new Set<number>();
  private completed = 0;
  private failed = false;
  private startedAt = 0;
  private endedAt = 0;

  begin(id: number, point: PointLike, time: number): void {
    if (!this.down.size) {
      const previous = this.location();
      if (
        time - this.endedAt > MAX_INTERVAL_SECONDS ||
        (previous && distance(previous, point) > MAX_MOVEMENT)
      )
        this.completed = 0;
      this.contacts.clear();
      this.failed = false;
      this.startedAt = time;
    }
    this.contacts.set(id, { start: point, point });
    this.down.add(id);
    if (this.contacts.size > this.touches) this.failed = true;
  }
  move(id: number, point: PointLike): void {
    const contact = this.contacts.get(id);
    if (!contact) return;
    contact.point = point;
    if (distance(contact.start, point) > MAX_MOVEMENT) this.failed = true;
  }
  /** Whether lifting this finger completes the last required tap. */
  end(id: number, point: PointLike, time: number): boolean {
    this.move(id, point);
    if (!this.down.delete(id) || this.down.size) return false;
    if (
      this.failed ||
      this.contacts.size !== this.touches ||
      time - this.startedAt > MAX_TAP_SECONDS
    ) {
      this.completed = 0;
      return false;
    }
    this.endedAt = time;
    if (++this.completed < this.taps) return false;
    this.completed = 0;
    return true;
  }
  cancel(id: number): void {
    this.down.delete(id);
    this.reset();
  }
  /** Ignores the fingers still down until all of them lift. */
  reset(): void {
    this.failed = true;
    this.completed = 0;
  }
  get fingers(): readonly PointLike[] {
    return [...this.contacts.values()].map((contact) => contact.point);
  }
  /** The centroid of the tap's fingers. */
  location(): Point | undefined {
    const { fingers } = this;
    if (!fingers.length) return undefined;
    const sum = fingers.reduce<Point>((total, [x, y]) => [total[0] + x, total[1] + y], [0, 0]);
    return [sum[0] / fingers.length, sum[1] / fingers.length];
  }
}
