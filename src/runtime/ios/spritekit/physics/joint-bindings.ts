import { floatBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { SkClass } from "../constants";
import { floatsMethod, pointArgument, Properties, type SkHost } from "../host";
import { JointState, newJointTraits, type JointKind, type JointTraits } from "./joint";
import { POINTS_PER_METER } from "./units";
import type { Physics } from "./worlds";

/** Where the points of a joint's class method start, after its two bodies. */
const ANCHOR = 2;
const SECOND = 4;

type FloatTrait = {
  [Name in keyof JointTraits]: JointTraits[Name] extends number ? Name : never;
}[keyof JointTraits];
interface JointClass {
  readonly name: string;
  readonly selector: string;
  readonly traits: (args: GuestArguments) => JointTraits;
  readonly floats: Readonly<Record<string, FloatTrait>>;
  readonly limited: boolean;
}
const oneAnchor = (args: GuestArguments) => newJointTraits(pointArgument(args, ANCHOR));
const twoAnchors = (args: GuestArguments) =>
  newJointTraits(pointArgument(args, ANCHOR), pointArgument(args, SECOND));
const CLASSES: Readonly<Record<JointKind, JointClass>> = {
  Pin: {
    name: SkClass.PinJoint,
    selector: "jointWithBodyA:bodyB:anchor:",
    traits: oneAnchor,
    floats: {
      lowerAngleLimit: "lower",
      upperAngleLimit: "upper",
      frictionTorque: "frictionTorque",
      rotationSpeed: "rotationSpeed",
    },
    limited: true,
  },
  Fixed: {
    name: SkClass.FixedJoint,
    selector: "jointWithBodyA:bodyB:anchor:",
    traits: oneAnchor,
    floats: {},
    limited: false,
  },
  Sliding: {
    name: SkClass.SlidingJoint,
    selector: "jointWithBodyA:bodyB:anchor:axis:",
    traits: (args) => {
      const anchor = pointArgument(args, ANCHOR);
      return newJointTraits(anchor, anchor, pointArgument(args, SECOND));
    },
    floats: { lowerDistanceLimit: "lower", upperDistanceLimit: "upper" },
    limited: true,
  },
  Spring: {
    name: SkClass.SpringJoint,
    selector: "jointWithBodyA:bodyB:anchorA:anchorB:",
    traits: twoAnchors,
    floats: { damping: "damping", frequency: "frequency" },
    limited: false,
  },
  Limit: {
    name: SkClass.LimitJoint,
    selector: "jointWithBodyA:bodyB:anchorA:anchorB:",
    traits: twoAnchors,
    floats: { maxLength: "maxLength" },
    limited: false,
  },
};
/** The classes of joints and what they inherit from. */
export const JOINT_CLASSES = Object.values(CLASSES).map(
  ({ name }) => [name, SkClass.Joint] as const,
);
export const jointClass = (kind: JointKind): string => CLASSES[kind].name;
export const JOINT_KINDS = ["Pin", "Fixed", "Sliding", "Spring", "Limit"] as const;

/** Replaces one of a joint's bodies; a joint that already holds is made anew. */
async function setBody(
  host: SkHost,
  { bodies }: Physics,
  joint: JointState,
  side: "bodyA" | "bodyB",
  pointer: number,
): Promise<void> {
  const previous = joint[side],
    body = bodies.of(pointer);
  if (body === previous) return;
  host.retain(pointer);
  joint.simulation?.part(joint);
  joint[side] = body;
  await host.release(previous.pointer);
}

/** SKPhysicsJoint and its subclasses. */
export function installJoints(host: SkHost, physics: Physics): void {
  const { bodies, joints } = physics,
    jointOf = (self: number) => joints.of(self);
  for (const kind of JOINT_KINDS) {
    const { name, selector, traits, floats, limited } = CLASSES[kind];
    host.method(name, true, selector, (self, args) => {
      const bodyA = bodies.of(args(0)),
        bodyB = bodies.of(args(1));
      const pointer = host.alloc(self);
      joints.add(new JointState(pointer, kind, bodyA, bodyB, traits(args)));
      return host.autorelease(pointer);
    });
    const properties = new Properties<JointState>(host, name, jointOf);
    for (const [property, field] of Object.entries(floats))
      properties.float(
        property,
        (joint) => joint.traits[field],
        (joint, value) => {
          joint.traits[field] = value;
          joint.stale = true;
        },
      );
    if (limited)
      properties.flag(
        "shouldEnableLimits",
        (joint) => joint.traits.limited,
        (joint, value) => {
          joint.traits.limited = value;
          joint.stale = true;
        },
      );
  }
  const joint = new Properties<JointState>(host, SkClass.Joint, jointOf);
  for (const [side, setter] of [
    ["bodyA", "setBodyA:"],
    ["bodyB", "setBodyB:"],
  ] as const) {
    joint.method(side, (self) => jointOf(self)[side].pointer);
    joint.method(setter, (self, args) => setBody(host, physics, jointOf(self), side, args(0)));
  }
  const load = (self: number) => {
    const { simulation, slot } = jointOf(self);
    return simulation?.world.jointLoad(slot) ?? [0, 0, 0];
  };
  floatsMethod(host, SkClass.Joint, false, "reactionForce", (self) => {
    const [x, y] = load(self);
    return [x * POINTS_PER_METER, y * POINTS_PER_METER];
  });
  joint.method("reactionTorque", (self) => {
    const [, , torque] = load(self);
    return floatBits(torque);
  });
  joint.method("dealloc", async (self) => {
    await joints.forget(self);
    await host.deallocAs("NSObject", self);
  });
}
