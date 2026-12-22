import loadBox2d, { type Box2d } from "../../../../../web/vendor/box2d.mjs";
import { WORD_BYTES } from "../../abi/scalars";
import { POINTS_PER_METER } from "./units";

/** The kinds of shape and joint that native/box2d numbers. */
export const EngineShapeKind = {
  Circle: 0,
  Polygon: 1,
  Segment: 2,
  OpenChain: 3,
  Loop: 4,
} as const;
export const EngineJointKind = { Pin: 0, Fixed: 1, Sliding: 2, Spring: 3, Limit: 4 } as const;
/** What about a body the host has changed, as bits. */
export const Change = { Place: 1, Velocity: 2, Force: 4, Slept: 8, Woke: 16 } as const;

/** The simulated span that the engine counts in. */
export const UNITS_PER_SECOND = 120;
const INPUT_WORDS = 12;

/** Lengths are in metres, points as x and y in turn. */
export interface EngineShape {
  readonly kind: number;
  readonly radius: number;
  readonly points: readonly number[];
}
/** A body as the engine takes it, in points, scene coordinates and SI masses. */
export interface EngineInput {
  readonly slot: number;
  readonly changes: number;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly spin: number;
  readonly forceX: number;
  readonly forceY: number;
  readonly torque: number;
}
export interface EngineTouch {
  readonly begins: boolean;
  readonly slotA: number;
  readonly slotB: number;
  readonly x: number;
  readonly y: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly impulse: number;
}
export interface EngineResults {
  touched(touch: EngineTouch): void;
  moved(
    slot: number,
    awake: boolean,
    x: number,
    y: number,
    angle: number,
    velocityX: number,
    velocityY: number,
    spin: number,
  ): void;
}
export interface RayHit {
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly normalX: number;
  readonly normalY: number;
  /** How far along the ray, from 0 to 1. */
  readonly fraction: number;
}
/** A number for the engine: whole numbers and floats differ in memory. */
type Word = { readonly float: number } | number;
export const engineFloat = (value: number): Word => ({ float: value });

/** Reads and writes the words that the host shares with the engine's memory. */
class Words {
  #ints = new Int32Array();
  #floats = new Float32Array();
  #at = 0;
  constructor(private readonly memory: WebAssembly.Memory) {}
  /** Goes to an address. The memory may have grown since the last time. */
  seek(address: number): this {
    if (this.#ints.buffer !== this.memory.buffer) {
      this.#ints = new Int32Array(this.memory.buffer);
      this.#floats = new Float32Array(this.memory.buffer);
    }
    this.#at = address / WORD_BYTES;
    return this;
  }
  int(): number {
    return this.#ints[this.#at++] ?? 0;
  }
  float(): number {
    return this.#floats[this.#at++] ?? 0;
  }
  /** A length, which the engine has in metres and the host in points. */
  length(): number {
    return this.float() * POINTS_PER_METER;
  }
  putInt(value: number): void {
    this.#ints[this.#at++] = value;
  }
  putFloat(value: number): void {
    this.#floats[this.#at++] = value;
  }
  putLength(value: number): void {
    this.putFloat(value / POINTS_PER_METER);
  }
}

/** One simulated world inside the engine. */
export class EngineWorld {
  readonly #words: Words;
  readonly #world: number;
  constructor(private readonly engine: Box2d) {
    this.#words = new Words(engine.memory);
    this.#world = engine.createWorld();
  }
  close(): void {
    this.engine.destroyWorld(this.#world);
  }

  addBody(slot: number, x: number, y: number, angle: number): void {
    this.engine.createBody(
      this.#world,
      slot,
      x / POINTS_PER_METER,
      y / POINTS_PER_METER,
      Math.cos(angle),
      Math.sin(angle),
    );
  }
  removeBody(slot: number): void {
    this.engine.destroyBody(this.#world, slot);
  }
  setShapes(slot: number, shapes: readonly EngineShape[]): void {
    this.#put(
      shapes.flatMap(({ kind, radius, points }): Word[] => [
        kind,
        points.length >> 1,
        engineFloat(radius),
        ...points.map(engineFloat),
      ]),
    );
    this.engine.setShapes(this.#world, slot, shapes.length);
  }
  setProperties(slot: number, properties: readonly Word[]): void {
    this.#put(properties);
    this.engine.setProperties(this.#world, slot);
  }
  addJoint(slot: number, joint: readonly Word[]): void {
    this.#put(joint);
    this.engine.createJoint(this.#world, slot);
  }
  tuneJoint(slot: number, joint: readonly Word[]): void {
    this.#put(joint);
    this.engine.tuneJoint(this.#world, slot);
  }
  removeJoint(slot: number): void {
    this.engine.destroyJoint(this.#world, slot);
  }
  /** The force and the torque of a joint in the last step, in SI units. */
  jointLoad(slot: number): readonly [number, number, number] {
    this.engine.readJoint(this.#world, slot);
    const words = this.#words.seek(this.engine.output());
    return [words.float(), words.float(), words.float()];
  }
  #put(values: readonly Word[]): void {
    const words = this.#words.seek(this.engine.input(values.length));
    for (const value of values)
      if (typeof value === "number") words.putInt(value);
      else words.putFloat(value.float);
  }

  /** Takes changes of bodies, simulates `units` spans, and reports what touched and moved. */
  step(
    inputs: readonly EngineInput[],
    units: number,
    gravityX: number,
    gravityY: number,
    results: EngineResults,
  ): void {
    const { engine } = this;
    const words = this.#words.seek(engine.input(inputs.length * INPUT_WORDS));
    for (const input of inputs) this.#putInput(words, input);
    engine.step(this.#world, inputs.length, units, 1 / UNITS_PER_SECOND, gravityX, gravityY);
    words.seek(engine.output());
    const touches = words.int(),
      moved = words.int();
    for (let index = 0; index < touches; index++)
      results.touched({
        begins: Boolean(words.int()),
        slotA: words.int(),
        slotB: words.int(),
        x: words.length(),
        y: words.length(),
        normalX: words.float(),
        normalY: words.float(),
        impulse: words.length(),
      });
    for (let index = 0; index < moved; index++) {
      const slot = words.int(),
        awake = Boolean(words.int()),
        x = words.length(),
        y = words.length(),
        cosine = words.float(),
        sine = words.float();
      results.moved(
        slot,
        awake,
        x,
        y,
        Math.atan2(sine, cosine),
        words.length(),
        words.length(),
        words.float(),
      );
    }
  }
  #putInput(words: Words, input: EngineInput): void {
    words.putInt(input.slot);
    words.putInt(input.changes);
    words.putLength(input.x);
    words.putLength(input.y);
    words.putFloat(Math.cos(input.angle));
    words.putFloat(Math.sin(input.angle));
    words.putLength(input.velocityX);
    words.putLength(input.velocityY);
    words.putFloat(input.spin);
    words.putLength(input.forceX);
    words.putLength(input.forceY);
    words.putFloat(input.torque);
  }

  alongRay(x: number, y: number, acrossX: number, acrossY: number): RayHit[] {
    const { engine } = this,
      [atX = 0, atY = 0, wide = 0, high = 0] = [x, y, acrossX, acrossY].map(
        (value) => value / POINTS_PER_METER,
      );
    engine.alongRay(this.#world, atX, atY, wide, high);
    const words = this.#words.seek(engine.output());
    return Array.from({ length: words.int() }, () => ({
      slot: words.int(),
      x: words.length(),
      y: words.length(),
      normalX: words.float(),
      normalY: words.float(),
      fraction: words.float(),
    }));
  }
  inBox(left: number, bottom: number, right: number, top: number): number[] {
    const { engine } = this,
      [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = [left, bottom, right, top].map(
        (value) => value / POINTS_PER_METER,
      );
    engine.inBox(this.#world, x1, y1, x2, y2);
    return this.#found();
  }
  atPoint(x: number, y: number): number[] {
    this.engine.atPoint(this.#world, x / POINTS_PER_METER, y / POINTS_PER_METER);
    return this.#found();
  }
  #found(): number[] {
    const words = this.#words.seek(this.engine.output());
    return Array.from({ length: words.int() }, () => words.int());
  }
}

let engine: Promise<Box2d> | undefined;
/** A new world. The engine is loaded when the first scene needs it. */
export async function createEngineWorld(): Promise<EngineWorld> {
  engine ??= loadBox2d();
  return new EngineWorld(await engine);
}
