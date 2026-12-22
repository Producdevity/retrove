import { SkClass } from "../constants";
import type { SkHost } from "../host";
import { BodyState } from "../physics/body";
import { JOINT_KINDS, jointClass } from "../physics/joint-bindings";
import { JointState, newJointTraits } from "../physics/joint";
import type { Physics } from "../physics/worlds";
import { SkCoder } from "./coder";
import { restoreFields, saveFields } from "./fields";

const NOTHING: ReadonlySet<string> = new Set();

/** Archives bodies, joints and worlds, and copies bodies. */
export function installPhysicsCoding(host: SkHost, physics: Physics): void {
  const { bodies, joints } = physics;
  const { Body, World, Joint } = SkClass;
  host.method(Body, false, "encodeWithCoder:", (self, args) =>
    new SkCoder(host, args(0)).setFields(saveFields(bodies.of(self).traits, NOTHING)),
  );
  host.method(Body, false, "initWithCoder:", async (self, args) => {
    const { traits } = new BodyState(self);
    restoreFields(traits, await new SkCoder(host, args(0)).fields(Body), NOTHING);
    bodies.of(self).assign(traits);
    return self;
  });
  host.method(Body, false, "copyWithZone:", (self) => {
    const copy = host.alloc(host.read(self));
    bodies.of(copy).assign(structuredClone(bodies.of(self).traits));
    return copy;
  });

  host.method(Joint, false, "encodeWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0)),
      { bodyA, bodyB, traits } = joints.of(self);
    await coder.setFields(saveFields(traits, NOTHING));
    await coder.setObject("retrove.bodyA", bodyA.pointer);
    await coder.setObject("retrove.bodyB", bodyB.pointer);
  });
  for (const kind of JOINT_KINDS)
    host.method(jointClass(kind), false, "initWithCoder:", async (self, args) => {
      const coder = new SkCoder(host, args(0)),
        traits = newJointTraits();
      restoreFields(traits, await coder.fields(jointClass(kind)), NOTHING);
      const bodyA = bodies.of(await coder.object("retrove.bodyA")),
        bodyB = bodies.of(await coder.object("retrove.bodyB"));
      joints.add(new JointState(self, kind, bodyA, bodyB, traits));
      return self;
    });

  host.method(World, false, "encodeWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0)),
      { gravityX, gravityY, speed, joints: held } = physics.world(self);
    await coder.setFields({ gravityX, gravityY, speed });
    await coder.setArray(
      "retrove.joints",
      held.map(({ pointer }) => pointer),
    );
  });
  host.method(World, false, "initWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0)),
      world = physics.world(self);
    const settings = { gravityX: 0, gravityY: 0, speed: 1 };
    restoreFields(settings, await coder.fields(World), NOTHING);
    Object.assign(world, settings);
    for (const joint of await coder.array("retrove.joints")) world.addJoint(joints.of(joint));
    return self;
  });
}
