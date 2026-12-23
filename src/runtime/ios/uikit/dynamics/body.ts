import { Change, type EngineInput } from "../../spritekit/physics/engine";
import type { Point } from "../touch/view-data";
import { POINTS_PER_METER } from "../../spritekit/physics/units";

const SQUARE_METER = POINTS_PER_METER * POINTS_PER_METER;
/** A rectangle's moment of inertia is a twelfth of the squares of its sides. */
const RECTANGLE_INERTIA = 12;
/** A view of this many square points and density 1 weighs one unit in UIKit. */
const UNIT_AREA = 10_000;
/** The acceleration of that view by a push of magnitude 1, in points per second squared. */
const UNIT_ACCELERATION = 100;
/** A push of magnitude 1 in the engine's units, whatever it pushes. */
const UNIT_FORCE = (UNIT_ACCELERATION * UNIT_AREA) / SQUARE_METER;

export interface Place {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly width: number;
  readonly height: number;
}

/** One dynamic item in the engine. Lengths are in points of the reference view. */
export class Body implements EngineInput {
  x = 0;
  y = 0;
  angle = 0;
  width = 0;
  height = 0;
  velocityX = 0;
  velocityY = 0;
  spin = 0;
  forceX = 0;
  forceY = 0;
  torque = 0;
  changes = 0;
  density = 1;
  rotates = true;
  resting = false;
  moved = false;
  /** The properties the engine has. */
  known = "";
  constructor(
    readonly item: number,
    readonly slot: number,
    place: Place,
  ) {
    this.put(place);
  }
  get mass(): number {
    return (this.density * this.width * this.height) / SQUARE_METER;
  }
  get inertia(): number {
    const { width, height } = this;
    return (this.mass * (width * width + height * height)) / RECTANGLE_INERTIA / SQUARE_METER;
  }
  put(place: Place): void {
    Object.assign(this, place);
    this.changes |= Change.Place | Change.Woke;
    this.resting = false;
  }
  wake(): void {
    this.changes |= Change.Woke;
    this.resting = false;
  }
  addMotion(x: number, y: number, spin: number): void {
    this.velocityX += x;
    this.velocityY += y;
    if (this.rotates) this.spin += spin;
    this.changes |= Change.Velocity;
    this.wake();
  }
  /** Accelerates until the next step, in points and radians per second squared. */
  accelerate(x: number, y: number, turn = 0): void {
    this.forceX += x * this.mass;
    this.forceY += y * this.mass;
    if (this.rotates) this.torque += turn * this.inertia;
    this.changes |= Change.Force;
    this.wake();
  }
  /** Pushes with UIKit's units at a point that turns with the item. */
  push([x, y]: Readonly<Point>, [offsetX, offsetY]: Readonly<Point>, instant: boolean): void {
    const cosine = Math.cos(this.angle),
      sine = Math.sin(this.angle),
      forceX = x * UNIT_FORCE,
      forceY = y * UNIT_FORCE,
      armX = offsetX * cosine - offsetY * sine,
      armY = offsetX * sine + offsetY * cosine,
      torque = (armX * forceY - armY * forceX) / SQUARE_METER;
    if (instant) {
      const { mass, inertia } = this;
      if (mass > 0) this.addMotion(forceX / mass, forceY / mass, torque / inertia);
      return;
    }
    this.forceX += forceX;
    this.forceY += forceY;
    if (this.rotates) this.torque += torque;
    this.changes |= Change.Force;
    this.wake();
  }
  /** Forgets what the engine has taken. */
  taken(): void {
    this.changes = this.forceX = this.forceY = this.torque = 0;
  }
  /** The corners of its rectangle around its centre. */
  get corners(): Point[] {
    const right = this.width / (1 + 1),
      bottom = this.height / (1 + 1);
    return [
      [-right, -bottom],
      [right, -bottom],
      [right, bottom],
      [-right, bottom],
    ];
  }
  /** The upright rectangle around the item: left, top, right, bottom. */
  get frame(): readonly [number, number, number, number] {
    const cosine = Math.abs(Math.cos(this.angle)),
      sine = Math.abs(Math.sin(this.angle)),
      halfWidth = (this.width * cosine + this.height * sine) / (1 + 1),
      halfHeight = (this.width * sine + this.height * cosine) / (1 + 1);
    return [this.x - halfWidth, this.y - halfHeight, this.x + halfWidth, this.y + halfHeight];
  }
}
