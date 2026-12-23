import { flattenPath } from "../../../graphics/core-graphics/path-flatten";
import {
  Change,
  engineFloat,
  type EngineInput,
  EngineJointKind,
  type EngineTouch,
  type EngineWorld,
} from "../../spritekit/physics/engine";
import { type BodyShape, engineShapes } from "../../spritekit/physics/shapes";
import { POINTS_PER_METER } from "../../spritekit/physics/units";
import type { Point } from "../touch/view-data";
import {
  AttachmentBehavior,
  type Behavior,
  type Boundary,
  CollisionBehavior,
  GravityBehavior,
  ItemBehavior,
} from "./behaviors";
import { Body, type Place } from "./body";
import { boundariesBit, filterOf, ofKind } from "./filters";

/** The acceleration of a gravity of magnitude 1, in points per second squared. */
export const GRAVITY = 1000;
/** What an item is made of when no behavior says, as in the engine UIKit shares with SpriteKit. */
const Plain = { friction: 0.2, elasticity: 0.2, resistance: 0.1 } as const;

/** Something that never moves by itself: a boundary, or the point an attachment hangs on. */
interface Fixed {
  readonly slot: number;
  readonly behavior: Behavior;
  readonly boundary?: Boundary;
  known: string;
}
export interface Touch {
  readonly begins: boolean;
  readonly first: Body;
  /** The other item, or the boundary it met. */
  readonly other: Body | { behavior: CollisionBehavior; identifier: number };
  readonly point: Point;
}
type Words = Parameters<EngineWorld["addJoint"]>[1];

/** The engine's bodies, boundaries and joints, kept the same as what the behaviors describe. */
export class DynamicsWorld {
  readonly bodies = new Map<number, Body>();
  readonly touches: Touch[] = [];
  readonly #fixed = new Map<string, Fixed>();
  readonly #joints = new Map<AttachmentBehavior, { slot: number; known: string }>();
  readonly #slots: (Body | Fixed | undefined)[] = [];
  readonly #changes: EngineInput[] = [];
  #joint = 0;
  #gravity: Point = [0, 0];
  constructor(private readonly engine: EngineWorld) {}

  close(): void {
    this.engine.close();
  }
  add(item: number, place: Place): void {
    const slot = this.#slot(),
      body = new Body(item, slot, place);
    this.#slots[slot] = body;
    this.engine.addBody(slot, body.x, body.y, body.angle);
    this.reshape(body);
    this.bodies.set(item, body);
  }
  /** Takes the item's size. */
  reshape(body: Body): void {
    this.engine.setShapes(
      body.slot,
      engineShapes([{ kind: "polygon", points: body.corners }], 1, 1),
    );
    body.known = "";
  }
  #slot(): number {
    const free = this.#slots.indexOf(undefined);
    return free < 0 ? this.#slots.length : free;
  }
  #drop(slot: number): void {
    this.engine.removeBody(slot);
    this.#slots[slot] = undefined;
  }

  /** Drops the bodies and joints that no behavior needs any more. */
  prune(behaviors: readonly Behavior[]): void {
    const attachments = ofKind(behaviors, AttachmentBehavior);
    for (const [attachment, { slot }] of this.#joints)
      if (!attachments.includes(attachment)) {
        this.engine.removeJoint(slot);
        this.#joints.delete(attachment);
      }
    const items = new Set(behaviors.flatMap((behavior) => behavior.items));
    for (const body of this.bodies.values())
      if (!items.has(body.item)) {
        this.#drop(body.slot);
        this.bodies.delete(body.item);
      }
  }
  /** Follows the behaviors, once every item of theirs has a body. */
  follow(behaviors: readonly Behavior[], bounds: ReadonlyMap<CollisionBehavior, Boundary>): void {
    const attachments = ofKind(behaviors, AttachmentBehavior),
      collisions = ofKind(behaviors, CollisionBehavior);
    this.prune(behaviors);
    this.#followFixed(attachments, collisions, bounds);
    this.#followGravity(ofKind(behaviors, GravityBehavior));
    for (const body of this.bodies.values())
      this.#describe(body, ofKind(behaviors, ItemBehavior), collisions, behaviors);
    for (const attachment of attachments) this.#join(attachment);
  }
  #describe(
    body: Body,
    materials: readonly ItemBehavior[],
    collisions: readonly CollisionBehavior[],
    behaviors: readonly Behavior[],
  ): void {
    const own = materials.filter(({ items }) => items.includes(body.item)),
      material = own.at(-1),
      { category, collision } = filterOf(body.item, collisions),
      falls = behaviors.find((behavior) => behavior instanceof GravityBehavior);
    body.density = material?.density ?? 1;
    body.rotates = own.every(({ allowsRotation }) => allowsRotation);
    const words = [
      1,
      category,
      collision,
      collision,
      0,
      Number(!body.rotates),
      engineFloat(body.density),
      engineFloat(material?.friction ?? Plain.friction),
      engineFloat(material?.elasticity ?? Plain.elasticity),
      engineFloat(material?.resistance ?? Plain.resistance),
      engineFloat(material?.angularResistance ?? Plain.resistance),
      engineFloat(Number(falls?.items.includes(body.item) ?? false)),
    ];
    const known = JSON.stringify(words);
    if (body.known !== known) {
      this.engine.setProperties(body.slot, words);
      body.wake();
    }
    body.known = known;
    for (const behavior of own) {
      const motion = behavior.pending.get(body.item);
      behavior.pending.delete(body.item);
      if (motion) body.addMotion(motion.x, motion.y, motion.spin);
    }
  }
  /** The engine has one gravity; the items of any other gravity behavior are pushed instead. */
  #followGravity([first, ...others]: readonly GravityBehavior[]): void {
    const [x, y] = first?.force.vector ?? [0, 0];
    this.#gravity = [(x * GRAVITY) / POINTS_PER_METER, (y * GRAVITY) / POINTS_PER_METER];
    for (const { items, force } of others)
      for (const item of items)
        this.bodies.get(item)?.accelerate(force.vector[0] * GRAVITY, force.vector[1] * GRAVITY);
  }
  #followFixed(
    attachments: readonly AttachmentBehavior[],
    collisions: readonly CollisionBehavior[],
    bounds: ReadonlyMap<CollisionBehavior, Boundary>,
  ): void {
    const wanted = new Set<string>();
    const want = (key: string, behavior: Behavior, boundary?: Boundary): Fixed => {
      wanted.add(key);
      let fixed = this.#fixed.get(key);
      if (!fixed) {
        const slot = this.#slot();
        fixed = { slot, behavior, known: "", ...(boundary && { boundary }) };
        this.#slots[slot] = fixed;
        this.engine.addBody(slot, 0, 0, 0);
        this.#fixed.set(key, fixed);
      }
      return fixed;
    };
    for (const attachment of attachments) {
      const { anchor } = attachment;
      if (!anchor) continue;
      const fixed = want(anchorKey(attachment), attachment),
        known = anchor.join();
      if (fixed.known !== known) this.#changes.push(moveTo(fixed.slot, anchor));
      if (fixed.known !== known) for (const item of attachment.items) this.bodies.get(item)?.wake();
      fixed.known = known;
    }
    collisions.forEach((collision, index) => {
      const reference = bounds.get(collision);
      for (const boundary of [...collision.boundaries, ...(reference ? [reference] : [])]) {
        const known = `${boundariesBit(index)} ${JSON.stringify(boundary.segments)}`,
          fixed = want(`${collision.pointer}/${boundary.identifier}`, collision, boundary);
        if (fixed.known !== known) this.#shape(fixed.slot, boundary, boundariesBit(index));
        fixed.known = known;
      }
    });
    for (const [key, { slot }] of this.#fixed)
      if (!wanted.has(key)) {
        this.#drop(slot);
        this.#fixed.delete(key);
        this.wake();
      }
  }
  #shape(slot: number, { segments }: Boundary, category: number): void {
    const shapes = flattenPath(segments).map(({ points, closed }): BodyShape => ({
      kind: "edges",
      points: points.map(([x, y]) => [x, y]),
      closed,
    }));
    this.engine.setShapes(slot, engineShapes(shapes, 1, 1));
    this.engine.setProperties(slot, [
      ...[0, category, 0, 0, 0, 0],
      ...[0, Plain.friction, 0, 0, 0, 0].map(engineFloat),
    ]);
    this.wake();
  }
  #join(attachment: AttachmentBehavior): void {
    const { anchor, items, offsets, length, frequency, damping } = attachment;
    const [first, second] = items.map((item) => this.bodies.get(item)?.slot),
      end = anchor ? this.#fixed.get(anchorKey(attachment))?.slot : second;
    if (first === undefined || end === undefined) return;
    const at = ([x, y]: Readonly<Point> = [0, 0]): Words =>
      [x, y].map((value) => engineFloat(value / POINTS_PER_METER));
    const words: Words = [
      EngineJointKind.Spring,
      first,
      end,
      ...at(offsets[0]),
      ...at(anchor ? undefined : offsets[1]),
      ...[1, 0, 0, length / POINTS_PER_METER].map(engineFloat),
      0,
      ...[0, 0].map(engineFloat),
      0,
      ...[0, 0, frequency, damping].map(engineFloat),
    ];
    const known = JSON.stringify(words),
      joint = this.#joints.get(attachment);
    if (joint?.known === known) return;
    if (joint) this.engine.removeJoint(joint.slot);
    const slot = joint?.slot ?? this.#joint++;
    this.engine.addJoint(slot, words);
    this.#joints.set(attachment, { slot, known });
    for (const item of items) this.bodies.get(item)?.wake();
  }

  wake(): void {
    for (const body of this.bodies.values()) body.wake();
  }
  step(units: number): void {
    const bodies = [...this.bodies.values()].filter(({ changes }) => changes);
    this.engine.step([...this.#changes, ...bodies], units, ...this.#gravity, this);
    this.#changes.length = 0;
    for (const body of bodies) body.taken();
  }
  touched({ begins, slotA, slotB, x, y }: EngineTouch): void {
    const pair = [this.#slots[slotA], this.#slots[slotB]],
      first = pair.find((each) => each instanceof Body),
      other = pair.find((each) => each !== first);
    if (!first || !other) return;
    if (other instanceof Body) this.touches.push({ begins, first, other, point: [x, y] });
    else if (other.behavior instanceof CollisionBehavior) {
      const { behavior, boundary } = other;
      const met = { behavior, identifier: boundary?.identifier ?? 0 };
      this.touches.push({ begins, first, other: met, point: [x, y] });
    }
  }
  moved(slot: number, awake: boolean, ...values: number[]): void {
    const body = this.#slots[slot];
    if (!(body instanceof Body)) return;
    const [x = 0, y = 0, angle = 0, velocityX = 0, velocityY = 0, spin = 0] = values;
    Object.assign(body, { x, y, angle, velocityX, velocityY, spin });
    body.moved = true;
    body.resting = !awake;
  }
}

const anchorKey = (attachment: AttachmentBehavior): string => `anchor ${attachment.pointer}`;
const moveTo = (slot: number, [x, y]: Readonly<Point>): EngineInput => ({
  slot,
  changes: Change.Place,
  x,
  y,
  angle: 0,
  velocityX: 0,
  velocityY: 0,
  spin: 0,
  forceX: 0,
  forceY: 0,
  torque: 0,
});
