import type { Segment } from "../../../graphics/core-graphics/paths";
import type { Point } from "../touch/view-data";
import type { Animator } from "./animator";

const DEFAULT_SNAP_DAMPING = 0.5;
/** UICollisionBehaviorModeEverything. */
const COLLIDE_WITH_EVERYTHING = 0xffffffff;

/** A UIDynamicBehavior: itself only a group of others. */
export class Behavior {
  parent: Behavior | undefined;
  /** The animator a behavior was added to; the children of a group have their parent's. */
  owner: Animator | undefined;
  readonly children: Behavior[] = [];
  /** The items it retains, in the order they were added. */
  readonly items: number[] = [];
  action = 0;
  constructor(readonly pointer: number) {}
  get animator(): Animator | undefined {
    return this.owner ?? this.parent?.animator;
  }
  /** Drops what it keeps for an item that was removed. */
  forget(_item: number): void {}
  *[Symbol.iterator](): Generator<Behavior> {
    yield this;
    for (const child of this.children) yield* child;
  }
}

/** A force's direction, which apps set as a vector or as an angle and a length. */
export class Direction {
  #length: number;
  constructor(
    private x: number,
    private y: number,
    private turn = Math.atan2(y, x),
  ) {
    this.#length = Math.hypot(x, y);
  }
  get vector(): Point {
    return [this.x, this.y];
  }
  get angle(): number {
    return this.turn;
  }
  get magnitude(): number {
    return this.#length;
  }
  aim([x, y]: Readonly<Point>): void {
    this.x = x;
    this.y = y;
    this.turn = Math.atan2(y, x);
    this.#length = Math.hypot(x, y);
  }
  set(angle: number, magnitude: number): void {
    this.turn = angle;
    this.#length = magnitude;
    this.x = Math.cos(angle) * magnitude;
    this.y = Math.sin(angle) * magnitude;
  }
}

export class GravityBehavior extends Behavior {
  readonly force = new Direction(0, 1);
}
export class PushBehavior extends Behavior {
  readonly force = new Direction(0, 0);
  active = true;
  /** Where the push acts, from an item's centre and turned with the item. */
  readonly offsets = new Map<number, Point>();
  constructor(
    pointer: number,
    /** UIPushBehaviorModeInstantaneous. */
    readonly instant: boolean,
  ) {
    super(pointer);
  }
  override forget(item: number): void {
    this.offsets.delete(item);
  }
}
export class SnapBehavior extends Behavior {
  damping = DEFAULT_SNAP_DAMPING;
  settled = false;
  constructor(
    pointer: number,
    readonly point: Point,
  ) {
    super(pointer);
  }
}

export interface Boundary {
  /** The guest's identifier, which the behavior retains; 0 for the reference bounds. */
  readonly identifier: number;
  /** The UIBezierPath it was made of, also retained. */
  readonly path: number;
  readonly segments: readonly Segment[];
}
export interface Insets {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}
export class CollisionBehavior extends Behavior {
  mode = COLLIDE_WITH_EVERYTHING;
  delegate = 0;
  /** How far the reference bounds are inset to make a boundary, if they are one. */
  insets: Insets | undefined;
  readonly boundaries: Boundary[] = [];
}

export interface Motion {
  x: number;
  y: number;
  spin: number;
}
/** UIDynamicItemBehavior: what its items are made of. */
export class ItemBehavior extends Behavior {
  elasticity = 0;
  friction = 0;
  density = 1;
  resistance = 0;
  angularResistance = 0;
  allowsRotation = true;
  /** Velocities added before the item was part of an animation. */
  readonly pending = new Map<number, Motion>();
  override forget(item: number): void {
    this.pending.delete(item);
  }
}

export class AttachmentBehavior extends Behavior {
  length = 0;
  frequency = 0;
  damping = 0;
  constructor(
    pointer: number,
    /** Where it holds each item, from the item's centre and turned with the item. */
    readonly offsets: readonly Point[],
    /** The fixed point the item hangs on, unless it holds two items together. */
    public anchor: Point | undefined,
  ) {
    super(pointer);
  }
}
