import type { Segment } from "../../../graphics/core-graphics/paths";
import { flattenPath } from "../../../graphics/core-graphics/path-flatten";
import { floatBits } from "../../abi/scalars";
import type { GuestArguments, HostMethod } from "../../objc/host";
import type { Point } from "../../uikit/touch/view-data";
import { HALF, SkClass } from "../constants";
import { float, pointArgument, Properties, type SkHost } from "../host";
import type { NodeStore } from "../nodes/store";
import type { BodyState, BodyTraits } from "./body";
import { convexHull, type BodyShape } from "./shapes";
import type { Physics } from "./worlds";

const CLASS = SkClass.Body;
const POINT_WORDS = 2;
const CORNERS_OF_TRIANGLE = 3;

function rectangle([x, y]: Readonly<Point>, width: number, height: number): BodyShape {
  const left = x - Math.abs(width) * HALF,
    bottom = y - Math.abs(height) * HALF,
    right = x + Math.abs(width) * HALF,
    top = y + Math.abs(height) * HALF;
  return {
    kind: "polygon",
    points: [
      [left, bottom],
      [right, bottom],
      [right, top],
      [left, top],
    ],
  };
}
const circle = (radius: number, center: Point): BodyShape => ({
  kind: "circle",
  radius: Math.abs(radius),
  center,
});
/** A path of edges; every subpath is a line of its own. */
function edges(segments: readonly Segment[], loop: boolean): BodyShape[] {
  return flattenPath(segments).map(({ points, closed }) => ({
    kind: "edges",
    points: points.map(([x, y]) => [x, y]),
    closed: loop || closed,
  }));
}

/** The class methods that make bodies. */
function installMakers(host: SkHost, { bodies }: Physics): void {
  const maker = (selector: string, shapes: (args: GuestArguments) => readonly BodyShape[]) =>
    host.method(CLASS, true, selector, (self, args) => {
      const made = shapes(args),
        pointer = host.alloc(self);
      bodies.of(pointer).setShapes(made);
      return host.autorelease(pointer);
    });
  const path = (args: GuestArguments): readonly Segment[] =>
    (args(0) ? host.graphics().pathSegments(args(0)) : undefined) ??
    host.invalid("A physics body needs a CGPath");

  maker("bodyWithCircleOfRadius:", (args) => [circle(float(args, 0), [0, 0])]);
  maker("bodyWithCircleOfRadius:center:", (args) => [
    circle(float(args, 0), pointArgument(args, 1)),
  ]);
  maker("bodyWithRectangleOfSize:", (args) => [rectangle([0, 0], ...pointArgument(args))]);
  maker("bodyWithRectangleOfSize:center:", (args) => [
    rectangle(pointArgument(args, POINT_WORDS), ...pointArgument(args)),
  ]);
  maker("bodyWithPolygonFromPath:", (args) => {
    const points = convexHull(
      flattenPath(path(args)).flatMap(({ points: line }) => line.map(([x, y]): Point => [x, y])),
    );
    if (points.length < CORNERS_OF_TRIANGLE)
      host.invalid("bodyWithPolygonFromPath: needs a path that encloses an area");
    return [{ kind: "polygon", points }];
  });
  maker("bodyWithEdgeFromPoint:toPoint:", (args) => [
    {
      kind: "edges",
      points: [pointArgument(args), pointArgument(args, POINT_WORDS)],
      closed: false,
    },
  ]);
  maker("bodyWithEdgeChainFromPath:", (args) => edges(path(args), false));
  maker("bodyWithEdgeLoopFromPath:", (args) => edges(path(args), true));
  maker("bodyWithEdgeLoopFromRect:", (args) => {
    const [x, y] = pointArgument(args),
      [width, height] = pointArgument(args, POINT_WORDS);
    return [
      {
        kind: "edges",
        points: [
          [x, y],
          [x + width, y],
          [x + width, y + height],
          [x, y + height],
        ],
        closed: true,
      },
    ];
  });
  // Only the shapes of the parts are used, not their other properties.
  maker("bodyWithBodies:", (args) =>
    host.items(args(0)).flatMap((part) => bodies.of(part).traits.shapes),
  );
}

function installTraits(host: SkHost, { bodies }: Physics): void {
  const properties = new Properties<BodyState>(host, CLASS, (self) => bodies.of(self));
  const change = (body: BodyState, traits: Partial<BodyTraits>) => {
    Object.assign(body.traits, traits);
    body.stale = true;
  };
  for (const name of ["friction", "restitution", "linearDamping", "angularDamping"] as const)
    properties.float(
      name,
      ({ traits }) => traits[name],
      (body, value) => change(body, { [name]: value }),
    );
  for (const [name, field] of [
    ["categoryBitMask", "category"],
    ["collisionBitMask", "collision"],
    ["contactTestBitMask", "contact"],
  ] as const)
    properties.integer(
      name,
      ({ traits }) => traits[field],
      (body, value) => change(body, { [field]: value >>> 0 }),
    );
  for (const [name, field] of [
    ["affectedByGravity", "gravity"],
    ["allowsRotation", "rotates"],
    ["usesPreciseCollisionDetection", "precise"],
  ] as const)
    properties.flag(
      name,
      ({ traits }) => traits[field],
      (body, value) => change(body, { [field]: value }),
    );
  properties.flag(
    "dynamic",
    ({ traits }) => traits.dynamic,
    (body, dynamic) => {
      change(body, { dynamic: dynamic && !body.isEdge });
      body.setVelocity(body.velocityX, body.velocityY);
    },
    "isDynamic",
  );
  properties.flag(
    "resting",
    (body) => body.resting,
    (body, resting) => body.setResting(resting),
    "isResting",
  );
  properties.float(
    "density",
    ({ traits }) => traits.density,
    (body, density) => change(body, { density, mass: density * body.area }),
  );
  properties.float(
    "mass",
    ({ traits }) => traits.mass,
    (body, mass) =>
      change(body, { mass, density: body.area > 0 ? mass / body.area : body.traits.density }),
  );
  properties.method("area", (self) => floatBits(bodies.of(self).area));
  properties.floats(
    "velocity",
    POINT_WORDS,
    (body) => [body.velocityX, body.velocityY],
    (body, [x = 0, y = 0]) => body.setVelocity(x, y),
  );
  properties.float(
    "angularVelocity",
    (body) => body.spin,
    (body, spin) => body.setSpin(spin),
  );
}

function installPushes(host: SkHost, { bodies }: Physics): void {
  const method = (selector: string, run: (body: BodyState, args: GuestArguments) => void) =>
    host.method(CLASS, false, selector, (self, args) => run(bodies.of(self), args));
  method("applyForce:", (body, args) => body.applyForce(...pointArgument(args)));
  method("applyForce:atPoint:", (body, args) =>
    body.applyForce(...pointArgument(args), pointArgument(args, POINT_WORDS)),
  );
  method("applyTorque:", (body, args) => body.applyTorque(float(args, 0)));
  method("applyImpulse:", (body, args) => body.applyImpulse(...pointArgument(args)));
  method("applyImpulse:atPoint:", (body, args) =>
    body.applyImpulse(...pointArgument(args), pointArgument(args, POINT_WORDS)),
  );
  method("applyAngularImpulse:", (body, args) => body.applyAngularImpulse(float(args, 0)));
}

/** SKPhysicsBody, and the body of an SKNode. */
export function installBodies(host: SkHost, nodes: NodeStore, physics: Physics): void {
  const { bodies } = physics;
  installMakers(host, physics);
  installTraits(host, physics);
  installPushes(host, physics);
  const method = (selector: string, implementation: HostMethod) =>
    host.method(CLASS, false, selector, implementation);
  method("node", (self) => bodies.of(self).node?.pointer ?? 0);
  method("joints", (self) => {
    const body = bodies.of(self),
      joints = physics.around(body)?.joints ?? [];
    return host.array(joints.filter((joint) => joint.joins(body)).map(({ pointer }) => pointer));
  });
  method("allContactedBodies", (self) => {
    const body = bodies.of(self);
    return host.array((physics.around(body)?.touching(body) ?? []).map(({ pointer }) => pointer));
  });
  method("dealloc", async (self) => {
    bodies.forget(self);
    await host.deallocAs("NSObject", self);
  });
  host.method(SkClass.Node, false, "physicsBody", (self) => nodes.of(self).body?.pointer ?? 0);
  host.method(SkClass.Node, false, "setPhysicsBody:", (self, args) =>
    bodies.attach(nodes.of(self), args(0)),
  );
}
