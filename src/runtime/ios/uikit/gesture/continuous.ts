import { PointerPhase, type PointerSample } from "../touch/pointer-queue";
import type { Point, PointLike } from "../touch/view-data";
import { GestureState } from "./states";
import { contactCenter } from "./tracker";

export const ContinuousKind = {
  Pan: "pan",
  Pinch: "pinch",
  Rotation: "rotation",
  LongPress: "longPress",
} as const;
export type ContinuousKind = (typeof ContinuousKind)[keyof typeof ContinuousKind];

const PAN_SLOP = 10;
const PINCH_SLOP = 3;
const ROTATION_SLOP = 0.035;
const TWO_FINGERS = 2;
const FULL_TURN = TWO_FINGERS * Math.PI;
export const NO_LIMIT = 0xffffffff;
const LONG_PRESS_SECONDS = 0.5;
const LONG_PRESS_MOVEMENT = 10;

const distance = (a: PointLike, b: PointLike): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (a: PointLike, b: PointLike): number => Math.atan2(b[1] - a[1], b[0] - a[0]);
/** The angle difference folded into (-pi, pi], so a rotation never jumps across the branch cut. */
function wrapped(value: number): number {
  return value - FULL_TURN * Math.round(value / FULL_TURN);
}

/**
 * Follows the fingers of a pan, pinch, rotation or long press and reports the state changes the
 * recognizer has to deliver. Everything is in window coordinates.
 */
export class ContinuousTracker {
  minTouches = 1;
  maxTouches = NO_LIMIT;
  duration = LONG_PRESS_SECONDS;
  movement = LONG_PRESS_MOVEMENT;
  /** Stored only: a long press that needs taps first is not recognized differently. */
  taps = 0;
  /** Decides, for the first finger down, whether the gesture may start there. */
  accepts: (point: PointLike) => boolean = () => true;
  state: number = GestureState.Possible;
  private readonly fingers = new Map<number, Point>();
  private ignored = new Set<number>();
  private readonly lifted = new Set<number>();
  private anchor: Point = [0, 0];
  private origin: Point = [0, 0];
  private initialDistance = 0;
  private initialAngle = 0;
  private scaleOffset = 1;
  private rotationOffset = 0;
  private pressStart = 0;
  private pressPoint: Point = [0, 0];
  private last: { time: number; value: readonly number[] } | undefined;
  private rate: readonly number[] = [0, 0];

  constructor(readonly kind: ContinuousKind) {}

  get points(): readonly PointLike[] {
    return [...this.fingers.values()];
  }
  location(): Point | undefined {
    return contactCenter(this.points);
  }
  get translation(): Point {
    const center = this.location() ?? this.origin;
    return [center[0] - this.origin[0], center[1] - this.origin[1]];
  }
  setTranslation(value: PointLike): void {
    const center = this.location() ?? this.origin;
    this.origin = [center[0] - value[0], center[1] - value[1]];
  }
  get velocity(): Point {
    return [this.rate[0] ?? 0, this.rate[1] ?? 0];
  }
  get scale(): number {
    return this.rawScale() * this.scaleOffset;
  }
  setScale(value: number): void {
    const raw = this.rawScale();
    this.scaleOffset = raw ? value / raw : 1;
  }
  get rotation(): number {
    return this.rawRotation() + this.rotationOffset;
  }
  setRotation(value: number): void {
    this.rotationOffset = value - this.rawRotation();
  }
  /** The rate of change of the scale or the rotation per second. */
  get change(): number {
    return this.rate[0] ?? 0;
  }

  feed({ type, id, point, time }: PointerSample): number[] {
    switch (type) {
      case PointerPhase.Down:
        return this.down(id, point, time);
      case PointerPhase.Move:
        return this.move(id, point, time);
      case PointerPhase.Up:
        return this.up(id, point, time, false);
      default:
        return this.up(id, point, time, true);
    }
  }
  /** Long presses begin on the clock, not on a touch event. */
  tick(now: number): number[] {
    if (
      this.kind !== ContinuousKind.LongPress ||
      this.state !== GestureState.Possible ||
      this.fingers.size !== this.minTouches ||
      now - this.pressStart < this.duration
    )
      return [];
    return this.enter(GestureState.Began);
  }
  /** Gives up the gesture; the fingers still down are ignored until all of them lift. */
  reset(): number[] {
    return this.fail();
  }
  /** Called once the state change has been delivered. */
  settle(): void {
    this.ignored = new Set([...this.fingers.keys()].filter((id) => !this.lifted.has(id)));
    this.lifted.clear();
    this.clear();
  }

  private rawScale(): number {
    const [first, second] = this.points;
    return first && second && this.initialDistance
      ? distance(first, second) / this.initialDistance
      : 1;
  }
  private rawRotation(): number {
    const [first, second] = this.points;
    return first && second ? wrapped(angle(first, second) - this.initialAngle) : 0;
  }
  private active(): boolean {
    return this.state === GestureState.Began || this.state === GestureState.Changed;
  }
  private clear(): void {
    this.fingers.clear();
    this.state = GestureState.Possible;
    this.scaleOffset = 1;
    this.rotationOffset = 0;
    this.last = undefined;
    this.rate = [0, 0];
  }
  private enter(state: number): number[] {
    this.state = state;
    return [state];
  }
  /** A finger that joins or leaves moves the center of the fingers, which is not movement. */
  private recenter(before: PointLike, center: PointLike): void {
    const shifted = ([x, y]: PointLike): Point => [
      x + center[0] - before[0],
      y + center[1] - before[1],
    ];
    this.origin = shifted(this.origin);
    this.anchor = shifted(this.anchor);
    this.last = undefined;
    this.rate = [0, 0];
  }
  private down(id: number, point: PointLike, time: number): number[] {
    if (this.ignored.size || (!this.fingers.size && !this.accepts(point))) {
      this.ignored.add(id);
      return [];
    }
    if (!this.fingers.size) this.clear();
    const before = this.location();
    this.fingers.set(id, [point[0], point[1]]);
    const center = this.location() ?? [0, 0];
    if (before) this.recenter(before, center);
    if (this.fingers.size > this.maxTouches) return this.fail();
    if (this.fingers.size === this.minTouches && !this.active()) {
      this.anchor = center;
      this.origin = center;
      this.pressStart = time;
      this.pressPoint = center;
    }
    const [first, second] = this.points;
    if (this.fingers.size === TWO_FINGERS && first && second && !this.active()) {
      this.initialDistance = distance(first, second);
      this.initialAngle = angle(first, second);
    }
    return [];
  }
  private move(id: number, point: PointLike, time: number): number[] {
    if (this.ignored.has(id)) return [];
    if (!this.fingers.has(id)) return [];
    this.fingers.set(id, [point[0], point[1]]);
    const observed = this.observation();
    if (this.last && time > this.last.time) {
      const span = time - this.last.time;
      this.rate = observed.map(
        (value, index) => (value - (this.last?.value[index] ?? value)) / span,
      );
    }
    this.last = { time, value: observed };
    if (this.active()) return this.enter(GestureState.Changed);
    return this.recognizes() ? this.enter(GestureState.Began) : this.drifted();
  }
  private observation(): number[] {
    switch (this.kind) {
      case ContinuousKind.Pinch:
        return [this.scale];
      case ContinuousKind.Rotation:
        return [this.rotation];
      default: {
        const center = this.location() ?? this.origin;
        return [center[0], center[1]];
      }
    }
  }
  private recognizes(): boolean {
    const center = this.location();
    if (!center) return false;
    switch (this.kind) {
      case ContinuousKind.Pan:
        return (
          this.fingers.size >= this.minTouches &&
          this.fingers.size <= this.maxTouches &&
          distance(center, this.anchor) >= PAN_SLOP
        );
      case ContinuousKind.Pinch:
        return this.fingers.size >= TWO_FINGERS && Math.abs(this.rawDistanceChange()) >= PINCH_SLOP;
      case ContinuousKind.Rotation:
        return this.fingers.size >= TWO_FINGERS && Math.abs(this.rawRotation()) >= ROTATION_SLOP;
      default:
        return false;
    }
  }
  private rawDistanceChange(): number {
    const [first, second] = this.points;
    return first && second ? distance(first, second) - this.initialDistance : 0;
  }
  /** A long press fails when the finger leaves its allowable radius before the delay. */
  private drifted(): number[] {
    const center = this.location();
    return this.kind === ContinuousKind.LongPress &&
      center &&
      distance(center, this.pressPoint) > this.movement
      ? this.fail()
      : [];
  }
  private fail(): number[] {
    const state = this.active() ? GestureState.Cancelled : GestureState.Failed;
    if (!this.fingers.size && this.state === GestureState.Possible) return [];
    this.state = state;
    return [state];
  }
  private up(id: number, point: PointLike, time: number, cancelled: boolean): number[] {
    if (this.ignored.delete(id) || !this.fingers.has(id)) return [];
    if (!cancelled) this.move(id, point, time);
    const wasActive = this.active();
    const needed = this.kind === ContinuousKind.Pan ? this.minTouches : TWO_FINGERS;
    const remaining = this.fingers.size - 1;
    if (!cancelled && this.kind !== ContinuousKind.LongPress && remaining >= needed) {
      const before = this.location();
      this.fingers.delete(id);
      const center = this.location();
      if (before && center) this.recenter(before, center);
      return [];
    }
    this.lifted.add(id);
    const state = wasActive
      ? cancelled
        ? GestureState.Cancelled
        : GestureState.Ended
      : GestureState.Failed;
    this.state = state;
    return [state];
  }
}
