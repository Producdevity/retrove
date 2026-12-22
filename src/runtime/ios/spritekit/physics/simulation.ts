import type { NodeState } from "../nodes/node-state";
import { Change, engineFloat, type EngineTouch, type EngineWorld, type RayHit } from "./engine";
import type { BodyState } from "./body";
import { Contacts } from "./contacts";
import type { JointState } from "./joint";
import { Pose } from "./pose";
import { engineShapes } from "./shapes";

const FULL_TURN = Math.PI + Math.PI;
/** The shorter way from one angle to another. */
const turnBetween = (from: number, to: number) => {
  const turn = (to - from) % FULL_TURN;
  if (turn > Math.PI) return turn - FULL_TURN;
  return turn < -Math.PI ? turn + FULL_TURN : turn;
};
function depthOf({ parent }: NodeState): number {
  return parent ? depthOf(parent) + 1 : 0;
}

/** Numbers for the engine, each used again once it is free. */
class Slots<Item> {
  readonly #items: (Item | undefined)[] = [];
  readonly #free: number[] = [];
  add(item: Item): number {
    const slot = this.#free.pop() ?? this.#items.length;
    this.#items[slot] = item;
    return slot;
  }
  remove(slot: number): void {
    this.#items[slot] = undefined;
    this.#free.push(slot);
  }
  at(slot: number): Item | undefined {
    return this.#items[slot];
  }
  *[Symbol.iterator](): Generator<Item> {
    for (const item of this.#items) if (item !== undefined) yield item;
  }
}

/** Keeps the bodies of one scene and those of the engine alike. */
export class Simulation {
  readonly contacts = new Contacts();
  readonly #bodies = new Slots<BodyState>();
  readonly #joints = new Slots<JointState>();
  /** The bodies in the scene, parents before their children. */
  readonly #order: BodyState[] = [];
  readonly #inputs: BodyState[] = [];
  readonly #pose = new Pose();
  #count = 0;

  constructor(
    readonly world: EngineWorld,
    /** Told when a body or a joint comes into the simulation or leaves it. */
    private readonly holder: {
      entered(body: BodyState): void;
      left(body: BodyState): void;
      parted(joint: JointState): void;
    },
  ) {}
  close(): void {
    for (const body of this.#bodies) this.#remove(body);
    this.world.close();
  }

  /** Takes what the app changed about bodies and joints. */
  follow(placed: Iterable<BodyState>, scene: NodeState, joints: Iterable<JointState>): void {
    const order = this.#order;
    order.length = 0;
    let nested = false;
    for (const body of placed) {
      const { node } = body;
      if (!node || node.root !== scene) continue;
      order.push(body);
      nested ||= node.parent !== undefined && node.parent !== scene;
    }
    if (nested) {
      const depths = new Map(order.map((body) => [body, body.node ? depthOf(body.node) : 0]));
      order.sort((a, b) => (depths.get(a) ?? 0) - (depths.get(b) ?? 0));
    }
    for (const body of order) this.#update(body);
    if (this.#count > order.length) {
      const present = new Set(order);
      for (const body of this.#bodies) if (!present.has(body)) this.#remove(body);
    }
    for (const joint of joints) this.#join(joint);
  }
  #update(body: BodyState): void {
    const { node } = body;
    if (!node) return;
    const pose = this.#pose.read(node);
    let shaped = body.follow(pose);
    if (body.simulation !== this) {
      if (body.simulation) body.simulation.#remove(body);
      this.#add(body);
      shaped = true;
    }
    if (shaped) {
      this.world.setShapes(
        body.slot,
        engineShapes(body.traits.shapes, body.seen.scaleX, body.seen.scaleY),
      );
      this.contacts.drop(body);
      body.stale = true;
    }
    if (body.stale) this.#setTraits(body);
  }
  #add(body: BodyState): void {
    body.simulation = this;
    body.slot = this.#bodies.add(body);
    this.#count++;
    this.world.addBody(body.slot, body.x, body.y, body.angle);
    body.changes = (body.changes & ~Change.Place) | Change.Velocity;
    this.holder.entered(body);
  }
  #remove(body: BodyState): void {
    for (const joint of this.#joints)
      if (joint.joins(body)) {
        this.part(joint);
        this.holder.parted(joint);
      }
    this.contacts.drop(body);
    this.world.removeBody(body.slot);
    this.#bodies.remove(body.slot);
    this.#count--;
    body.simulation = undefined;
    this.holder.left(body);
  }
  #setTraits(body: BodyState): void {
    const { traits } = body,
      { area } = body.spreadAt(body.seen);
    body.stale = false;
    this.world.setProperties(body.slot, [
      Number(traits.dynamic),
      traits.category,
      traits.collision,
      traits.contact,
      Number(traits.precise),
      Number(!traits.rotates),
      engineFloat(area > 0 ? traits.mass / area : 0),
      engineFloat(traits.friction),
      engineFloat(traits.restitution),
      engineFloat(traits.linearDamping),
      engineFloat(traits.angularDamping),
      engineFloat(Number(traits.gravity)),
    ]);
  }

  /** Joins two bodies once both are in the simulation. */
  #join(joint: JointState): void {
    if (joint.simulation === this) {
      if (joint.stale) this.world.tuneJoint(joint.slot, joint.describe());
    } else if (joint.bodyA.simulation === this && joint.bodyB.simulation === this) {
      joint.simulation = this;
      joint.slot = this.#joints.add(joint);
      this.world.addJoint(joint.slot, joint.describe());
    }
    joint.stale = false;
  }
  part(joint: JointState): void {
    if (joint.simulation !== this) return;
    this.world.removeJoint(joint.slot);
    this.#joints.remove(joint.slot);
    joint.simulation = undefined;
  }

  /** Simulates `units` spans, which may be none to only take changes, and moves the nodes. */
  step(units: number, gravityX: number, gravityY: number): void {
    const inputs = this.#inputs;
    inputs.length = 0;
    for (const body of this.#order) if (body.changes) inputs.push(body);
    this.world.step(inputs, units, gravityX, gravityY, this);
    for (const body of inputs) {
      // Forces last until time has passed.
      body.changes &= units > 0 ? 0 : Change.Force;
      if (units > 0) body.forceX = body.forceY = body.torque = 0;
    }
    for (const body of this.#order) this.#moveNode(body);
  }
  touched(touch: EngineTouch): void {
    const a = this.#bodies.at(touch.slotA),
      b = this.#bodies.at(touch.slotB);
    if (a && b) this.contacts.touched(a, b, touch);
  }
  moved(
    slot: number,
    awake: boolean,
    x: number,
    y: number,
    angle: number,
    velocityX: number,
    velocityY: number,
    spin: number,
  ): void {
    const body = this.#bodies.at(slot);
    if (!body) return;
    body.moved = true;
    body.resting = !awake;
    body.x = x;
    body.y = y;
    body.angle = angle;
    Object.assign(body.traits, { velocityX, velocityY, spin });
  }
  /** Puts the node where its body is, also when only the parent moved. */
  #moveNode(body: BodyState): void {
    const { node, seen, moved } = body,
      pose = this.#pose;
    body.moved = false;
    if (!node?.parent || !body.traits.dynamic) return;
    pose.read(node);
    if (!moved && seen.samePlace(pose)) return;
    const turned = turnBetween(pose.angle, body.angle);
    pose.read(node.parent).place(node, body.x, body.y, turned);
    // SpriteKit keeps the rotation of a simulated node within half a turn.
    node.rotation = turnBetween(0, node.rotation);
    seen.copy(pose.read(node));
  }

  bodiesInBox(left: number, bottom: number, right: number, top: number): BodyState[] {
    return this.#found(this.world.inBox(left, bottom, right, top));
  }
  bodiesAt(x: number, y: number): BodyState[] {
    return this.#found(this.world.atPoint(x, y));
  }
  /** The bodies a ray enters, nearest first. */
  bodiesAlong(x: number, y: number, endX: number, endY: number): [BodyState, RayHit][] {
    const hits = this.world.alongRay(x, y, endX - x, endY - y),
      nearest = new Map<BodyState, RayHit>();
    for (const hit of hits.sort((a, b) => a.fraction - b.fraction)) {
      const body = this.#bodies.at(hit.slot);
      if (body && !nearest.has(body)) nearest.set(body, hit);
    }
    return [...nearest];
  }
  /** A body is found once however many of its shapes match. */
  #found(slots: readonly number[]): BodyState[] {
    const found = new Set<BodyState>();
    for (const slot of slots) {
      const body = this.#bodies.at(slot);
      if (body) found.add(body);
    }
    return [...found];
  }
}
