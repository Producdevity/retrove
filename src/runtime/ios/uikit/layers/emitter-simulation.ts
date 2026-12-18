import type { RGBA } from "../../../graphics/core-graphics/colors/model";

/** The values of a CAEmitterCell the simulation reads. */
export interface CellSpec {
  readonly birthRate: number;
  readonly lifetime: number;
  readonly lifetimeRange: number;
  readonly velocity: number;
  readonly velocityRange: number;
  readonly emissionLongitude: number;
  readonly emissionRange: number;
  readonly xAcceleration: number;
  readonly yAcceleration: number;
  readonly scale: number;
  readonly scaleRange: number;
  readonly scaleSpeed: number;
  readonly spin: number;
  readonly spinRange: number;
  readonly color: RGBA;
  /** Random spread of each channel, then how fast it changes per second. */
  readonly range: RGBA;
  readonly speed: RGBA;
  readonly contents: number;
  readonly contentsScale: number;
}
export interface EmitterSpec {
  readonly birthRate: number;
  readonly lifetime: number;
  readonly velocity: number;
  readonly scale: number;
  readonly spin: number;
  readonly seed: number;
  readonly position: readonly [number, number];
  readonly size: readonly [number, number];
  readonly shape: string;
  readonly mode: string;
  readonly cells: readonly CellSpec[];
}
export interface Particle {
  readonly cell: number;
  readonly born: number;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly rotation: number;
  readonly color: RGBA;
}

/** No cell keeps more than this many particles alive at once. */
export const MAX_PARTICLES_PER_CELL = 2000;
const HALF = 0.5;
const PAIR = 2;
const TWO_PI = Math.PI * PAIR;
const HASH_SEED = 0x9e3779b9;
const HASH_MULTIPLY_FIRST = 0x85ebca6b;
const HASH_MULTIPLY_LAST = 0xc2b2ae35;
const HASH_SHIFT_FIRST = 13;
const HASH_SHIFT_LAST = 16;
const UINT32_BITS = 32;
const UINT32_RANGE = PAIR ** UINT32_BITS;
const Channel = {
  Lifetime: 1,
  Velocity: 2,
  Direction: 3,
  Scale: 4,
  Spin: 5,
  Red: 6,
  Green: 7,
  Blue: 8,
  Alpha: 9,
  Origin: 10,
  Edge: 11,
} as const;

/** A repeatable number in [0, 1) for a seed, particle and attribute. */
export function unit(seed: number, cell: number, index: number, channel: number): number {
  let hash = seed ^ HASH_SEED;
  for (const part of [cell, index, channel]) {
    hash = Math.imul(hash ^ part, HASH_MULTIPLY_FIRST);
    hash ^= hash >>> HASH_SHIFT_FIRST;
  }
  hash = Math.imul(hash, HASH_MULTIPLY_LAST);
  hash ^= hash >>> HASH_SHIFT_LAST;
  return (hash >>> 0) / UINT32_RANGE;
}
const signed = (value: number): number => (value - HALF) * PAIR;

function origin(spec: EmitterSpec, cell: number, index: number): [number, number] {
  const [width, height] = spec.size;
  const random = (channel: number) => unit(spec.seed, cell, index, channel);
  const surface = spec.mode === "outline" || spec.mode === "surface";
  switch (spec.shape) {
    case "line":
      return [
        spec.mode === "points"
          ? signed(Math.round(random(Channel.Origin))) * width * HALF
          : signed(random(Channel.Origin)) * width * HALF,
        0,
      ];
    case "rectangle":
    case "cuboid": {
      const [x, y] = [signed(random(Channel.Origin)), signed(random(Channel.Edge))];
      if (spec.mode === "points")
        return [Math.sign(x) * width * HALF, Math.sign(y) * height * HALF];
      if (!surface) return [x * width * HALF, y * height * HALF];
      return Math.abs(x) > Math.abs(y)
        ? [Math.sign(x) * width * HALF, y * height * HALF]
        : [x * width * HALF, Math.sign(y) * height * HALF];
    }
    case "circle":
    case "sphere": {
      const angle = random(Channel.Origin) * TWO_PI;
      const reach =
        Math.max(width, height) *
        HALF *
        (surface || spec.mode === "points" ? 1 : Math.sqrt(random(Channel.Edge)));
      return [Math.cos(angle) * reach, Math.sin(angle) * reach];
    }
    default:
      return [0, 0];
  }
}

function particle(
  spec: EmitterSpec,
  cellIndex: number,
  cell: CellSpec,
  index: number,
  age: number,
  born: number,
): Particle {
  const random = (channel: number) => unit(spec.seed, cellIndex, index, channel);
  const speed =
    (cell.velocity + signed(random(Channel.Velocity)) * cell.velocityRange) * spec.velocity;
  const heading = cell.emissionLongitude + signed(random(Channel.Direction)) * cell.emissionRange;
  const [startX, startY] = origin(spec, cellIndex, index);
  const channels = [Channel.Red, Channel.Green, Channel.Blue, Channel.Alpha] as const;
  const color = channels.map((channel, at) =>
    Math.min(
      1,
      Math.max(
        0,
        (cell.color[at] ?? 1) +
          signed(random(channel)) * (cell.range[at] ?? 0) +
          (cell.speed[at] ?? 0) * age,
      ),
    ),
  );
  const [red = 1, green = 1, blue = 1, alpha = 1] = color;
  const size =
    (cell.scale + signed(random(Channel.Scale)) * cell.scaleRange + cell.scaleSpeed * age) *
    spec.scale;
  return {
    cell: cellIndex,
    born,
    x:
      spec.position[0] +
      startX +
      Math.cos(heading) * speed * age +
      HALF * cell.xAcceleration * age * age,
    y:
      spec.position[1] +
      startY +
      Math.sin(heading) * speed * age +
      HALF * cell.yAcceleration * age * age,
    scale: Math.max(0, size),
    rotation: (cell.spin + signed(random(Channel.Spin)) * cell.spinRange) * spec.spin * age,
    color: [red, green, blue, alpha],
  };
}

/** The particles alive `elapsed` seconds after emission began; the same inputs give the same particles. */
export function simulate(spec: EmitterSpec, elapsed: number): Particle[] {
  const alive: Particle[] = [];
  spec.cells.forEach((cell, cellIndex) => {
    const rate = cell.birthRate * spec.birthRate;
    if (rate <= 0 || elapsed < 0) return;
    const longest = (cell.lifetime + Math.abs(cell.lifetimeRange)) * spec.lifetime;
    const last = Math.floor(elapsed * rate);
    const first = Math.max(0, Math.ceil((elapsed - longest) * rate), last - MAX_PARTICLES_PER_CELL);
    for (let index = first; index <= last; index++) {
      const born = index / rate;
      const life =
        (cell.lifetime +
          signed(unit(spec.seed, cellIndex, index, Channel.Lifetime)) * cell.lifetimeRange) *
        spec.lifetime;
      const age = elapsed - born;
      if (age >= 0 && age <= life) alive.push(particle(spec, cellIndex, cell, index, age, born));
    }
  });
  return alive;
}
