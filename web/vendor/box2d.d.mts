/** The functions of native/box2d. Worlds are addresses; bodies and joints are the caller's slots. */
export interface Box2d {
  readonly memory: WebAssembly.Memory;
  input(words: number): number;
  output(): number;
  createWorld(): number;
  destroyWorld(world: number): void;
  createBody(
    world: number,
    slot: number,
    x: number,
    y: number,
    cosine: number,
    sine: number,
  ): void;
  destroyBody(world: number, slot: number): void;
  setShapes(world: number, slot: number, shapes: number): void;
  setProperties(world: number, slot: number): void;
  step(
    world: number,
    inputs: number,
    units: number,
    seconds: number,
    gravityX: number,
    gravityY: number,
  ): void;
  alongRay(world: number, x: number, y: number, acrossX: number, acrossY: number): void;
  inBox(world: number, left: number, bottom: number, right: number, top: number): void;
  atPoint(world: number, x: number, y: number): void;
  createJoint(world: number, slot: number): void;
  tuneJoint(world: number, slot: number): void;
  destroyJoint(world: number, slot: number): void;
  readJoint(world: number, slot: number): void;
}
export default function loadBox2d(): Promise<Box2d>;
