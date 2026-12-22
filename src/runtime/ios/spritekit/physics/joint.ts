import type { Point } from "../../uikit/touch/view-data";
import type { BodyState } from "./body";
import { EngineJointKind, engineFloat } from "./engine";
import type { Simulation } from "./simulation";
import { POINTS_PER_METER } from "./units";

export type JointKind = keyof typeof EngineJointKind;
/** The engine limits a pin to a little less than half a turn each way. */
const WIDEST_SHARE = 0.99;
const WIDEST_LIMIT = Math.PI * WIDEST_SHARE;

/** What an app can set about a joint. Points are in scene coordinates. */
export interface JointTraits {
  anchorA: Point;
  anchorB: Point;
  axis: Point;
  limited: boolean;
  /** Angles of a pin, distances of a sliding joint. */
  lower: number;
  upper: number;
  frictionTorque: number;
  rotationSpeed: number;
  frequency: number;
  damping: number;
  maxLength: number;
}

const distance = (a: Readonly<Point>, b: Readonly<Point>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const newJointTraits = (
  anchorA: Point = [0, 0],
  anchorB: Point = anchorA,
  axis: Point = [1, 0],
): JointTraits => ({
  anchorA,
  anchorB,
  axis,
  limited: false,
  lower: 0,
  upper: 0,
  frictionTorque: 0,
  rotationSpeed: 0,
  frequency: 0,
  damping: 0,
  maxLength: distance(anchorA, anchorB),
});

/** An SKPhysicsJoint. */
export class JointState {
  /** The simulation that holds the bodies together, and the joint's number there. */
  simulation: Simulation | undefined;
  slot = 0;
  /** Whether the engine has other traits. */
  stale = false;

  constructor(
    readonly pointer: number,
    readonly kind: JointKind,
    /** The joint retains its bodies. */
    public bodyA: BodyState,
    public bodyB: BodyState,
    readonly traits: JointTraits,
  ) {}

  joins(body: BodyState): boolean {
    return this.bodyA === body || this.bodyB === body;
  }
  /** The words of native/box2d's Joint. The bodies must be in the simulation. */
  describe(): Parameters<Simulation["world"]["addJoint"]>[1] {
    const { kind, bodyA, bodyB, traits } = this;
    const [axisX, axisY] = turned(traits.axis, bodyA.angle),
      length = Math.hypot(axisX, axisY) || 1;
    const [lower, upper] = [
      Math.min(traits.lower, traits.upper),
      Math.max(traits.lower, traits.upper),
    ].map((value) =>
      kind === "Pin"
        ? Math.min(WIDEST_LIMIT, Math.max(-WIDEST_LIMIT, value))
        : value / POINTS_PER_METER,
    );
    return [
      EngineJointKind[kind],
      bodyA.slot,
      bodyB.slot,
      ...anchorIn(bodyA, traits.anchorA),
      ...anchorIn(bodyB, traits.anchorB),
      engineFloat(axisX / length),
      engineFloat(axisY / length),
      engineFloat(bodyB.angle - bodyA.angle),
      engineFloat(distance(traits.anchorA, traits.anchorB) / POINTS_PER_METER),
      Number(traits.limited),
      engineFloat(lower ?? 0),
      engineFloat(kind === "Limit" ? traits.maxLength / POINTS_PER_METER : (upper ?? 0)),
      Number(traits.frictionTorque > 0),
      engineFloat(traits.frictionTorque),
      engineFloat(traits.rotationSpeed),
      engineFloat(traits.frequency),
      engineFloat(traits.damping),
    ];
  }
}

/** A direction of the scene in the coordinates of a body at an angle. */
function turned([x, y]: Readonly<Point>, angle: number): Point {
  const cosine = Math.cos(angle),
    sine = Math.sin(angle);
  return [x * cosine + y * sine, y * cosine - x * sine];
}
function anchorIn(body: BodyState, [x, y]: Readonly<Point>) {
  return turned([x - body.x, y - body.y], body.angle).map((value) =>
    engineFloat(value / POINTS_PER_METER),
  );
}
