import type { Point } from "../../uikit/touch/view-data";
import type { NodeState } from "../nodes/node-state";
import { Change, type EngineInput } from "./engine";
import { Pose } from "./pose";
import { spreadOf, type BodyShape, type Spread } from "./shapes";
import type { Simulation } from "./simulation";
import { EVERY_CATEGORY, POINTS_PER_METER } from "./units";

const DEFAULT_FRICTION = 0.2;
const DEFAULT_RESTITUTION = 0.2;
const DEFAULT_DAMPING = 0.1;

/** What an app can set about a body, which is also what is archived and copied. */
export interface BodyTraits {
  shapes: BodyShape[];
  dynamic: boolean;
  gravity: boolean;
  rotates: boolean;
  precise: boolean;
  category: number;
  collision: number;
  contact: number;
  density: number;
  /** In kilograms. */
  mass: number;
  friction: number;
  restitution: number;
  linearDamping: number;
  angularDamping: number;
  /** In points for each second, and radians. */
  velocityX: number;
  velocityY: number;
  spin: number;
}
const newTraits = (): BodyTraits => ({
  shapes: [],
  dynamic: true,
  gravity: true,
  rotates: true,
  precise: false,
  category: EVERY_CATEGORY,
  collision: EVERY_CATEGORY,
  contact: 0,
  density: 1,
  mass: 0,
  friction: DEFAULT_FRICTION,
  restitution: DEFAULT_RESTITUTION,
  linearDamping: DEFAULT_DAMPING,
  angularDamping: DEFAULT_DAMPING,
  velocityX: 0,
  velocityY: 0,
  spin: 0,
});

let made = 0;
const here = new Pose();

/** An SKPhysicsBody. */
export class BodyState implements EngineInput {
  /** Tells bodies apart for as long as the app runs, unlike pointers and slots. */
  readonly id = made++;
  readonly traits = newTraits();
  /** The size of the shapes before scaling, in square metres. */
  area = 0;
  node: NodeState | undefined;
  resting = false;
  forceX = 0;
  forceY = 0;
  torque = 0;

  /** The simulation the body takes part in, and its number there. */
  simulation: Simulation | undefined;
  slot = 0;
  /** What the engine does not know yet, as bits of `Change`. */
  changes = 0;
  /** Whether the engine has other traits. */
  stale = false;
  /** Whether the simulation moved the body in the current frame. */
  moved = false;
  /** The place of the node when it was last compared with the simulation. */
  readonly seen = new Pose();
  /** The place of the body in the engine. */
  x = 0;
  y = 0;
  angle = 0;
  #spread: Spread | undefined;
  readonly #measured = new Pose();

  constructor(readonly pointer: number) {}

  get velocityX(): number {
    return this.traits.velocityX;
  }
  get velocityY(): number {
    return this.traits.velocityY;
  }
  get spin(): number {
    return this.traits.spin;
  }
  /** Edges never move. */
  get isEdge(): boolean {
    return this.traits.shapes.some(({ kind }) => kind === "edges");
  }
  setShapes(shapes: readonly BodyShape[]): void {
    this.traits.shapes = [...shapes];
    if (this.isEdge) this.traits.dynamic = false;
    this.area = spreadOf(shapes).area;
    this.traits.mass = this.area * this.traits.density;
  }
  /** Takes the traits of an archived or copied body. */
  assign(traits: BodyTraits): void {
    Object.assign(this.traits, traits);
    this.area = spreadOf(traits.shapes).area;
  }
  /** How the mass is spread at the scale of a pose. */
  spreadAt(pose: Readonly<Pose>): Spread {
    if (!this.#spread || !this.#measured.sameScale(pose)) {
      this.#spread = spreadOf(this.traits.shapes, pose.scaleX, pose.scaleY);
      this.#measured.copy(pose);
    }
    return this.#spread;
  }
  /** Follows the node, and returns whether its scale changed. */
  follow(pose: Readonly<Pose>): boolean {
    const scaled = !this.seen.sameScale(pose);
    if (!this.seen.samePlace(pose)) {
      this.x = pose.x;
      this.y = pose.y;
      this.angle = pose.angle;
      this.changes |= Change.Place;
    }
    this.seen.copy(pose);
    return scaled;
  }

  get #moves(): boolean {
    return this.traits.dynamic && this.traits.mass > 0;
  }
  #wake(change: number): void {
    this.changes = (this.changes & ~Change.Slept) | change | Change.Woke;
    this.resting = false;
  }
  /** Where the node is now, which the app may have moved since the last frame. */
  #pose(): Pose {
    return this.node ? here.read(this.node) : this.seen;
  }
  /** The turning effect of a push at a point of the scene, in SI units. */
  #leverage(pushX: number, pushY: number, at: Readonly<Point>): number {
    const pose = this.#pose(),
      [x, y] = this.spreadAt(pose).center,
      cosine = Math.cos(pose.angle),
      sine = Math.sin(pose.angle);
    const armX = at[0] - (pose.x + x * cosine - y * sine),
      armY = at[1] - (pose.y + x * sine + y * cosine);
    return (armX * pushY - armY * pushX) / (POINTS_PER_METER * POINTS_PER_METER);
  }
  /** Only dynamic bodies have a velocity, and edges are never dynamic. */
  setDynamic(dynamic: boolean): void {
    const { traits } = this;
    traits.dynamic = dynamic && !this.isEdge;
    if (!traits.dynamic) traits.velocityX = traits.velocityY = traits.spin = 0;
    this.stale = true;
    this.#wake(Change.Velocity);
  }
  setVelocity(x: number, y: number): void {
    if (!this.traits.dynamic) return;
    this.traits.velocityX = x;
    this.traits.velocityY = y;
    this.#wake(Change.Velocity);
  }
  setSpin(spin: number): void {
    if (!this.traits.dynamic) return;
    this.traits.spin = spin;
    this.#wake(Change.Velocity);
  }
  applyImpulse(x: number, y: number, at?: Readonly<Point>): void {
    if (!this.#moves) return;
    const { traits } = this;
    this.setVelocity(traits.velocityX + x / traits.mass, traits.velocityY + y / traits.mass);
    if (at) this.applyAngularImpulse(this.#leverage(x, y, at));
  }
  applyAngularImpulse(impulse: number): void {
    const { traits } = this,
      inertia = this.spreadAt(this.#pose()).inertia * traits.mass;
    if (this.#moves && traits.rotates && inertia > 0) this.setSpin(traits.spin + impulse / inertia);
  }
  applyForce(x: number, y: number, at?: Readonly<Point>): void {
    if (!this.#moves) return;
    this.forceX += x;
    this.forceY += y;
    if (at) this.torque += this.#leverage(x, y, at);
    this.#wake(Change.Force);
  }
  applyTorque(torque: number): void {
    if (!this.#moves) return;
    this.torque += torque;
    this.#wake(Change.Force);
  }
  setResting(resting: boolean): void {
    if (!resting) return this.#wake(0);
    this.setVelocity(0, 0);
    this.setSpin(0);
    this.changes = (this.changes & ~Change.Woke) | Change.Slept;
    this.resting = true;
    return undefined;
  }
}
