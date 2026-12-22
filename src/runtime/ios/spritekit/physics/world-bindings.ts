import { floatBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { SkClass } from "../constants";
import { floatsMethod, pointArgument, Properties, type SkHost } from "../host";
import type { NodeStore } from "../nodes/store";
import type { BodyState } from "./body";
import type { Meeting } from "./contacts";
import type { PhysicsWorld } from "./physics-world";
import type { Physics } from "./worlds";

const CLASS = SkClass.World;
const POINT_WORDS = 2;
const LINE_WORDS = 4;

/** A body that was found, and what a block gets to know about it. */
interface Found {
  readonly body: BodyState;
  readonly details: readonly number[];
}
interface Query {
  /** The selector of the first match, and the one that calls a block with every match. */
  readonly first: string;
  readonly each: string;
  /** The words of the query itself; the block comes after them. */
  readonly words: number;
  readonly find: (world: PhysicsWorld, args: GuestArguments) => Promise<Found[]>;
}
const QUERIES: readonly Query[] = [
  {
    first: "bodyAtPoint:",
    each: "enumerateBodiesAtPoint:usingBlock:",
    words: POINT_WORDS,
    find: async (world, args) => {
      const simulation = await world.ready();
      return simulation?.bodiesAt(...pointArgument(args)).map(plain) ?? [];
    },
  },
  {
    first: "bodyInRect:",
    each: "enumerateBodiesInRect:usingBlock:",
    words: LINE_WORDS,
    find: async (world, args) => {
      const [x, y] = pointArgument(args),
        [width, height] = pointArgument(args, POINT_WORDS);
      const simulation = await world.ready();
      return simulation?.bodiesInBox(x, y, x + width, y + height).map(plain) ?? [];
    },
  },
  {
    first: "bodyAlongRayStart:end:",
    each: "enumerateBodiesAlongRayStart:end:usingBlock:",
    words: LINE_WORDS,
    find: async (world, args) => {
      const simulation = await world.ready();
      const found = simulation?.bodiesAlong(
        ...pointArgument(args),
        ...pointArgument(args, POINT_WORDS),
      );
      return (found ?? []).map(([body, hit]) => ({
        body,
        details: [hit.x, hit.y, hit.normalX, hit.normalY].map(floatBits),
      }));
    },
  },
];
function plain(body: BodyState): Found {
  return { body, details: [] };
}

function installQueries(host: SkHost, physics: Physics): void {
  const each = async (found: readonly Found[], block: number) => {
    const stop = host.core.memory.zero(1);
    // The block may remove bodies, and with them their last references.
    for (const { body } of found) host.retain(body.pointer);
    try {
      for (const { body, details } of found) {
        await host.callBlock(block, [body.pointer, ...details, stop]);
        if (host.core.memory.bytes(stop, 1)[0]) break;
      }
    } finally {
      host.core.guest.heap.free(stop);
      for (const { body } of found) await host.release(body.pointer);
    }
  };
  for (const query of QUERIES) {
    host.method(CLASS, false, query.first, async (self, args) => {
      const [found] = await query.find(physics.world(self), args);
      return found?.body.pointer ?? 0;
    });
    host.method(CLASS, false, query.each, async (self, args) =>
      each(await query.find(physics.world(self), args), args(query.words)),
    );
  }
}

function installContacts(host: SkHost, { contacts }: Physics): void {
  const method = (selector: string, value: (contact: Meeting) => number) =>
    host.method(SkClass.Contact, false, selector, (self) => value(contacts.of(self)));
  method("bodyA", ({ a }) => a.pointer);
  method("bodyB", ({ b }) => b.pointer);
  method("collisionImpulse", ({ touch }) => floatBits(touch.impulse));
  floatsMethod(host, SkClass.Contact, false, "contactPoint", (self) => {
    const { touch } = contacts.of(self);
    return [touch.x, touch.y];
  });
  floatsMethod(host, SkClass.Contact, false, "contactNormal", (self) => {
    const { touch } = contacts.of(self);
    return [touch.normalX, touch.normalY];
  });
  host.method(SkClass.Contact, false, "dealloc", async (self) => {
    await contacts.forget(self);
    await host.deallocAs("NSObject", self);
  });
}

/** SKPhysicsWorld and SKPhysicsContact. */
export function installWorlds(host: SkHost, nodes: NodeStore, physics: Physics): void {
  const properties = new Properties<PhysicsWorld>(host, CLASS, (self) => physics.world(self));
  properties.floats(
    "gravity",
    POINT_WORDS,
    (world) => [world.gravityX, world.gravityY],
    (world, [x = 0, y = 0]) => {
      world.gravityX = x;
      world.gravityY = y;
    },
  );
  properties.float(
    "speed",
    (world) => world.speed,
    (world, speed) => {
      world.speed = speed;
    },
  );
  properties.integer(
    "contactDelegate",
    (world) => world.delegate,
    (world, delegate) => {
      world.delegate = delegate;
    },
  );
  properties.method("addJoint:", (self, args) =>
    physics.world(self).addJoint(physics.joints.of(args(0))),
  );
  properties.method("removeJoint:", (self, args) =>
    physics.world(self).removeJoint(physics.joints.of(args(0))),
  );
  properties.method("removeAllJoints", async (self) => {
    const world = physics.world(self);
    for (const joint of [...world.joints]) await world.removeJoint(joint);
  });
  properties.method("dealloc", async (self) => {
    await physics.world(self).close();
    physics.forgetWorld(self);
    await host.deallocAs("NSObject", self);
  });
  installQueries(host, physics);
  installContacts(host, physics);
  host.method(SkClass.Scene, false, "physicsWorld", (self) => physics.of(nodes.of(self)).pointer);
}
