import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { NodeState } from "../nodes/node-state";
import { BodyState } from "./body";
import type { ContactEvent, Meeting } from "./contacts";
import type { JointState } from "./joint";

/** The states behind the app's SKPhysicsBody objects. */
export class BodyStore {
  readonly #bodies = new Map<number, BodyState>();
  /** The bodies that belong to a node. */
  readonly placed = new Set<BodyState>();
  constructor(private readonly host: SkHost) {}

  of(pointer: number): BodyState {
    let body = this.#bodies.get(pointer);
    if (!body) {
      if (!this.host.isKind(pointer, SkClass.Body))
        this.host.invalid("The object is not an SKPhysicsBody");
      body = new BodyState(pointer);
      this.#bodies.set(pointer, body);
    }
    return body;
  }
  forget(pointer: number): void {
    this.#bodies.delete(pointer);
  }
  /** Gives a node its body, which it retains; a body belongs to one node. */
  async attach(node: NodeState, pointer: number): Promise<void> {
    const body = pointer ? this.of(pointer) : undefined,
      previous = node.body;
    if (body === previous) return;
    if (body) {
      this.host.retain(body.pointer);
      if (body.node) await this.attach(body.node, 0);
      body.node = node;
      this.placed.add(body);
    }
    node.body = body;
    if (!previous) return;
    previous.node = undefined;
    this.placed.delete(previous);
    await this.host.release(previous.pointer);
  }
}

/** The states behind the app's SKPhysicsJoint objects. */
export class JointStore {
  readonly #joints = new Map<number, JointState>();
  constructor(private readonly host: SkHost) {}
  of(pointer: number): JointState {
    const joint = this.#joints.get(pointer);
    if (!joint) return this.host.invalid("The object is not an SKPhysicsJoint");
    return joint;
  }
  add(joint: JointState): void {
    this.host.retain(joint.bodyA.pointer);
    this.host.retain(joint.bodyB.pointer);
    this.#joints.set(joint.pointer, joint);
  }
  async forget(pointer: number): Promise<void> {
    const joint = this.#joints.get(pointer);
    if (!joint) return;
    this.#joints.delete(pointer);
    await this.host.release(joint.bodyA.pointer);
    await this.host.release(joint.bodyB.pointer);
  }
}

const isReported = ({ a, b }: Meeting) =>
  (a.traits.contact & b.traits.category) !== 0 || (b.traits.contact & a.traits.category) !== 0;

/** SKPhysicsContact objects, which only exist to be given to a delegate. */
export class ContactStore {
  readonly #contacts = new Map<number, Meeting>();
  constructor(private readonly host: SkHost) {}
  of(pointer: number): Meeting {
    const contact = this.#contacts.get(pointer);
    if (!contact) return this.host.invalid("The object is not an SKPhysicsContact");
    return contact;
  }
  async forget(pointer: number): Promise<void> {
    const contact = this.#contacts.get(pointer);
    if (!contact) return;
    this.#contacts.delete(pointer);
    await this.host.release(contact.a.pointer);
    await this.host.release(contact.b.pointer);
  }
  /** Tells a delegate about a contact when the masks of the bodies ask for it. */
  async tell(delegate: number, { begins, meeting }: ContactEvent): Promise<void> {
    if (!isReported(meeting)) return;
    const { host } = this,
      pointer = host.alloc(host.classNamed(SkClass.Contact));
    host.retain(meeting.a.pointer);
    host.retain(meeting.b.pointer);
    this.#contacts.set(pointer, meeting);
    try {
      const selector = begins ? "didBeginContact:" : "didEndContact:";
      await host.send(delegate, selector, [pointer], true);
    } finally {
      await host.release(pointer);
    }
  }
}
