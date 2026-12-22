import type { SkHost } from "../host";
import type { NodeState } from "../nodes/node-state";
import type { BodyState } from "./body";
import { createEngineWorld, UNITS_PER_SECOND } from "./engine";
import type { JointState } from "./joint";
import { Simulation } from "./simulation";
import type { BodyStore, ContactStore } from "./stores";

const EARTH_GRAVITY = -9.8;
/** A frame simulates a quarter of a second at most, so a slow one does not slow the next. */
const MOST_UNITS = 30;

/** An SKPhysicsWorld. */
export class PhysicsWorld {
  gravityX = 0;
  gravityY = EARTH_GRAVITY;
  speed = 1;
  /** Not retained. */
  delegate = 0;
  /** The scene whose nodes take part, which retains this world. */
  scene: NodeState | undefined;
  /** The joints, which the world retains. */
  readonly joints: JointState[] = [];
  #simulation: Simulation | undefined;
  /** Simulated time that a frame had too much or too little of, in engine units. */
  #rest = 0;
  /** Objects that left, which contacts may still refer to. */
  #departed: number[] = [];

  constructor(
    readonly pointer: number,
    private readonly host: SkHost,
    private readonly bodies: BodyStore,
    private readonly contacts: ContactStore,
  ) {}

  /** Runs the physics of a frame and tells the delegate about contacts. */
  async advance(seconds: number): Promise<void> {
    const simulation = await this.#follow();
    if (!simulation) return;
    const due = seconds * Math.max(0, this.speed) * UNITS_PER_SECOND + this.#rest,
      units = Math.min(MOST_UNITS, Math.max(0, Math.round(due)));
    this.#rest = units === MOST_UNITS ? 0 : due - units;
    if (units === 0) return;
    simulation.step(units, this.gravityX, this.gravityY);
    for (const event of simulation.contacts.take())
      if (this.delegate) await this.contacts.tell(this.delegate, event);
    await this.#releaseDeparted();
  }
  /** The simulation as the app would see it now; undefined while the scene has no bodies. */
  async ready(): Promise<Simulation | undefined> {
    const simulation = await this.#follow();
    simulation?.step(0, this.gravityX, this.gravityY);
    return simulation;
  }
  async #follow(): Promise<Simulation | undefined> {
    const { scene } = this,
      { placed } = this.bodies;
    if (!scene || (!this.#simulation && !hasBodies(placed, scene))) return undefined;
    this.#simulation ??= new Simulation(await createEngineWorld(), {
      entered: (body) => {
        this.host.retain(body.pointer);
      },
      left: (body) => this.#departed.push(body.pointer),
      parted: (joint) => this.#drop(joint),
    });
    this.#simulation.follow(placed, scene, this.joints);
    return this.#simulation;
  }
  touching(body: BodyState): BodyState[] {
    return this.#simulation?.contacts.of(body) ?? [];
  }

  addJoint(joint: JointState): void {
    if (this.joints.includes(joint)) return;
    this.host.retain(joint.pointer);
    this.joints.push(joint);
  }
  async removeJoint(joint: JointState): Promise<void> {
    joint.simulation?.part(joint);
    if (this.#drop(joint)) await this.#releaseDeparted();
  }
  #drop(joint: JointState): boolean {
    const index = this.joints.indexOf(joint);
    if (index < 0) return false;
    this.joints.splice(index, 1);
    this.#departed.push(joint.pointer);
    return true;
  }
  async #releaseDeparted(): Promise<void> {
    const departed = this.#departed;
    this.#departed = [];
    for (const pointer of departed) await this.host.release(pointer);
  }
  /** Ends the simulation when the scene goes. */
  async close(): Promise<void> {
    this.scene = undefined;
    this.#simulation?.close();
    this.#simulation = undefined;
    for (const joint of [...this.joints]) this.#drop(joint);
    await this.#releaseDeparted();
  }
}

function hasBodies(placed: Iterable<BodyState>, scene: NodeState): boolean {
  for (const { node } of placed) if (node?.root === scene) return true;
  return false;
}
