import { createEngineWorld, UNITS_PER_SECOND } from "../../spritekit/physics/engine";
import type { Point } from "../touch/view-data";
import {
  type Behavior,
  type Boundary,
  CollisionBehavior,
  PushBehavior,
  SnapBehavior,
} from "./behaviors";
import type { Body, Place } from "./body";
import { ofKind, sharedBy } from "./filters";
import { type Touch, DynamicsWorld } from "./world";

/** The most time one frame simulates, so that a pause does not throw everything away. */
const LONGEST_FRAME = 0.1;
/** How a snap pulls: its angular frequency, and the least damping that still ends. */
const SNAPS_PER_SECOND = 2;
const SNAP_FREQUENCY = (Math.PI + Math.PI) * SNAPS_PER_SECOND;
const LEAST_DAMPING = 0.2;
/** Closer and slower than this a snap has arrived, in points, radians and either per second. */
const Arrived = { Distance: 0.5, Angle: 0.01, Speed: 5, Spin: 0.1 } as const;

/** What an animator needs from the app. */
export interface AnimatorHost {
  /** Keeps a guest object alive until it is released. */
  retain(object: number): number;
  release(object: number): Promise<void>;
  place(item: number): Promise<Place>;
  move(body: Body): Promise<void>;
  /** The rectangle its reference bounds make, inset. */
  bounds(collision: CollisionBehavior): Promise<Boundary>;
  touched(collision: CollisionBehavior, touch: Touch): Promise<void>;
  act(behavior: Behavior): Promise<void>;
  /** Everything has moved for this frame. */
  moved(): Promise<void>;
  /** Starts or stops the frames. */
  run(running: boolean): Promise<void>;
}

/** A UIDynamicAnimator: moves items by its behaviors until everything rests. */
export class Animator {
  readonly behaviors: Behavior[] = [];
  delegate = 0;
  running = false;
  elapsed = 0;
  #world: DynamicsWorld | undefined;
  /** Time that is not yet a whole unit of the engine. */
  #rest = 0;
  /** Something changed during the frame, which therefore is not the last one. */
  #changed = false;
  constructor(
    readonly pointer: number,
    /** The view whose coordinates it uses, or the collection view layout it animates. */
    readonly reference: { readonly view: number; readonly layout: number },
    private readonly host: AnimatorHost,
  ) {}

  get all(): Behavior[] {
    return this.behaviors.flatMap((behavior) => [...behavior]);
  }
  body(item: number): Body | undefined {
    return this.#world?.bodies.get(item);
  }
  get bodies(): Body[] {
    return [...(this.#world?.bodies.values() ?? [])];
  }
  close(): void {
    this.running = false;
    this.#world?.close();
    this.#world = undefined;
  }

  /** Starts again after something changed. */
  async wake(): Promise<void> {
    this.#world?.wake();
    this.#changed = true;
    if (this.running || !this.behaviors.length) return;
    this.running = true;
    await this.host.run(true);
  }
  /** Forgets how the items moved that no behavior has any more: they start anew if they return. */
  prune(): void {
    this.#world?.prune(this.all);
  }
  async replace(item: number): Promise<void> {
    const body = this.body(item);
    if (!body) return;
    const place = await this.host.place(item);
    if (this.body(item) !== body) return;
    body.put(place);
    this.#world?.reshape(body);
    await this.wake();
  }

  async frame(seconds: number): Promise<void> {
    if (!this.running) return;
    const time = Math.min(seconds, LONGEST_FRAME) + this.#rest,
      units = Math.floor(time * UNITS_PER_SECOND);
    this.#rest = time - units / UNITS_PER_SECOND;
    if (!units) return;
    const held = new Set<number>();
    /** Keeps what a frame works with alive, as the app may let go of it in any message. */
    const hold = (behaviors: readonly Behavior[]): void => {
      for (const { pointer, items } of behaviors)
        for (const object of [pointer, ...items])
          if (!held.has(object)) held.add(this.host.retain(object));
    };
    this.host.retain(this.pointer);
    try {
      const world = (this.#world ??= new DynamicsWorld(await createEngineWorld()));
      hold(this.all);
      this.#changed = false;
      hold(await this.#follow(world));
      await this.#advance(world, units);
    } finally {
      for (const object of held) await this.host.release(object);
      await this.host.release(this.pointer);
    }
  }
  async #advance(world: DynamicsWorld, units: number): Promise<void> {
    const behaviors = this.all;
    const pushing = this.#push(world, behaviors),
      snapping = this.#snap(world, ofKind(behaviors, SnapBehavior), units / UNITS_PER_SECOND);
    world.step(units);
    this.elapsed += units / UNITS_PER_SECOND;
    await this.#report(world, ofKind(behaviors, CollisionBehavior));
    for (const behavior of behaviors)
      if (behavior.action && behavior.animator === this) await this.host.act(behavior);
    if (this.#changed || pushing || snapping) return;
    if ([...world.bodies.values()].some(({ resting }) => !resting)) return;
    this.running = false;
    await this.host.run(false);
  }
  /** Makes the world what the behaviors describe, and returns them. */
  async #follow(world: DynamicsWorld): Promise<Behavior[]> {
    for (const { items } of this.all)
      for (const item of [...items])
        if (!world.bodies.has(item)) world.add(item, await this.host.place(item));
    const bounds = new Map<CollisionBehavior, Boundary>();
    for (const collision of ofKind(this.all, CollisionBehavior))
      if (collision.insets) bounds.set(collision, await this.host.bounds(collision));
    const behaviors = this.all;
    world.follow(behaviors, bounds);
    return behaviors;
  }
  /** Applies the pushes, and returns whether one goes on. */
  #push(world: DynamicsWorld, behaviors: readonly Behavior[]): boolean {
    let goesOn = false;
    for (const push of ofKind(behaviors, PushBehavior)) {
      if (!push.active) continue;
      for (const item of push.items)
        world.bodies
          .get(item)
          ?.push(push.force.vector, push.offsets.get(item) ?? [0, 0], push.instant);
      if (push.instant) push.active = false;
      else goesOn ||= push.items.length > 0 && push.force.magnitude !== 0;
    }
    return goesOn;
  }
  /** Pulls the snapped items to their points like springs, and returns whether one is on its way. */
  #snap(world: DynamicsWorld, snaps: readonly SnapBehavior[], seconds: number): boolean {
    let onTheWay = false;
    for (const snap of snaps)
      for (const item of snap.items) {
        const body = world.bodies.get(item);
        if (!body) continue;
        snap.settled = arrived(body, snap.point);
        if (snap.settled) {
          const { width, height } = body;
          if (body.resting) continue;
          body.put({ x: snap.point[0], y: snap.point[1], angle: 0, width, height });
          body.addMotion(-body.velocityX, -body.velocityY, -body.spin);
          continue;
        }
        onTheWay = true;
        const damping = LEAST_DAMPING + (1 - LEAST_DAMPING) * snap.damping;
        // The spring's force at the end of the step, which stays stable for long steps.
        const soft = 1 / (1 + (1 + 1) * damping * SNAP_FREQUENCY * seconds);
        const pull = (away: number, speed: number) =>
          -SNAP_FREQUENCY * (SNAP_FREQUENCY * away + (1 + 1) * damping * speed) * soft;
        body.accelerate(
          pull(body.x - snap.point[0], body.velocityX),
          pull(body.y - snap.point[1], body.velocityY),
          pull(body.angle, body.spin),
        );
      }
    return onTheWay;
  }
  async #report(world: DynamicsWorld, collisions: readonly CollisionBehavior[]): Promise<void> {
    let moved = false;
    for (const body of world.bodies.values()) {
      if (!body.moved) continue;
      body.moved = false;
      moved = true;
      await this.host.move(body);
    }
    if (moved) await this.host.moved();
    for (const touch of world.touches.splice(0)) {
      const { first, other } = touch;
      const tell =
        "behavior" in other ? [other.behavior] : sharedBy(first.item, other.item, collisions);
      for (const collision of tell)
        if (collision.animator === this && stillThere(collision, touch))
          await this.host.touched(collision, touch);
    }
  }
}

/** Whether a behavior still has everything that touched. */
function stillThere({ items, boundaries }: CollisionBehavior, { first, other }: Touch): boolean {
  if (!items.includes(first.item)) return false;
  if (!("behavior" in other)) return items.includes(other.item);
  const { identifier } = other;
  return !identifier || boundaries.some((boundary) => boundary.identifier === identifier);
}
function arrived(body: Body, [x, y]: Readonly<Point>): boolean {
  return (
    Math.hypot(body.x - x, body.y - y) < Arrived.Distance &&
    Math.hypot(body.velocityX, body.velocityY) < Arrived.Speed &&
    Math.abs(body.angle) < Arrived.Angle &&
    Math.abs(body.spin) < Arrived.Spin
  );
}
