import { vi } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { GuestMemory } from "../../memory/guest-memory";
import { write32 } from "../../memory/guest-memory";
import type { RasterContext } from "./bitmap-context";
import { QuartzObjects, type CoreGraphicsObjc } from "./quartz-objects";

export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const DEFAULT_SIDE = 100;
const DEFAULT_MITER_LIMIT = 10;
/** Records the path operations; Node has no Path2D. */
export class FakePath {
  readonly ops: string[] = [];
  moveTo(x: number, y: number) {
    this.ops.push(`M${x},${y}`);
  }
  lineTo(x: number, y: number) {
    this.ops.push(`L${x},${y}`);
  }
  rect(x: number, y: number, width: number, height: number) {
    this.ops.push(`R${x},${y},${width},${height}`);
  }
  closePath() {
    this.ops.push("Z");
  }
}
export const installPath2D = () => vi.stubGlobal("Path2D", FakePath);

/** A recording stand-in for a 2D canvas; only what the Quartz drawing code touches. */
export class FakeCanvas {
  fillStyle: unknown = "black";
  strokeStyle: unknown = "black";
  readonly canvas: { width: number; height: number };
  constructor(width = DEFAULT_SIDE, height = DEFAULT_SIDE) {
    this.canvas = { width, height };
  }
  readonly log: string[] = [];
  lineWidth = 1;
  lineCap: "butt" | "round" | "square" = "butt";
  lineJoin: "miter" | "round" | "bevel" = "miter";
  miterLimit = DEFAULT_MITER_LIMIT;
  lineDashOffset = 0;
  dash: number[] = [];
  readonly pathOps: string[] = [];
  readonly gradients: { args: number[]; stops: [number, string][] }[] = [];
  readonly patterns: { transforms: Matrix[]; source: unknown }[] = [];
  readonly fills: { style: unknown; rule: unknown }[] = [];
  readonly rects: { style: unknown; rect: number[]; transform: Matrix }[] = [];
  private matrix: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  getTransform() {
    const { a, b, c, d, e, f } = this.matrix;
    const det = a * d - b * c;
    const inverse = () => ({
      a: d / det,
      b: -b / det,
      c: -c / det,
      d: a / det,
      e: (c * f - d * e) / det,
      f: (b * e - a * f) / det,
      transformPoint: (point: { x: number; y: number }) => ({
        x: (d * (point.x - e) - c * (point.y - f)) / det,
        y: (-b * (point.x - e) + a * (point.y - f)) / det,
      }),
    });
    return { ...this.matrix, inverse };
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.matrix = { a, b, c, d, e, f };
  }
  save() {
    this.log.push("save");
  }
  restore() {
    this.log.push("restore");
  }
  beginPath() {
    this.pathOps.length = 0;
  }
  moveTo(x: number, y: number) {
    this.pathOps.push(`M${x},${y}`);
  }
  lineTo(x: number, y: number) {
    this.pathOps.push(`L${x},${y}`);
  }
  closePath() {
    this.pathOps.push("Z");
  }
  readonly clips: unknown[] = [];
  resets = 0;
  clip(path: unknown) {
    this.clips.push(path);
  }
  resetClip() {
    this.resets++;
  }
  getLineDash() {
    return this.dash;
  }
  fill(path: unknown) {
    this.fills.push({ style: this.fillStyle, rule: path });
  }
  fillRect(x: number, y: number, width: number, height: number) {
    this.rects.push({
      style: this.fillStyle,
      rect: [x, y, width, height],
      transform: { ...this.matrix },
    });
  }
  createLinearGradient(...args: number[]) {
    return this.gradient(args);
  }
  createRadialGradient(...args: number[]) {
    return this.gradient(args);
  }
  createPattern(source: unknown) {
    const transforms: Matrix[] = [];
    this.patterns.push({ transforms, source });
    return { setTransform: (matrix: Matrix) => void transforms.push(matrix) };
  }
  private gradient(args: number[]) {
    const stops: [number, string][] = [];
    this.gradients.push({ args, stops });
    return { addColorStop: (offset: number, color: string) => void stops.push([offset, color]) };
  }
}
const isRaster = (value: unknown): value is RasterContext => value instanceof FakeCanvas;
export function raster(canvas: FakeCanvas): RasterContext {
  if (!isRaster(canvas)) throw new Error("not a canvas");
  return canvas;
}

export type GuestFunction = (args: number[]) => number | void | Promise<number | void>;
const MEMORY_BYTES = 0x40000;
const FIRST_ADDRESS = 0x1000;
const ALIGN = 4;

/** Guest memory, a bump heap and guest-callable functions for tests. */
export function quartzKit(objc: Partial<CoreGraphicsObjc> = {}) {
  const bytes = new Uint8Array(MEMORY_BYTES);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = FIRST_ADDRESS;
  const alloc = (size: number): number => {
    const at = top;
    top += (size + ALIGN - 1) & ~(ALIGN - 1);
    return at;
  };
  const heap = { zero: alloc, free: () => undefined };
  const guest = new Map<number, GuestFunction>();
  const callGuest = async (target: number, args: number[]): Promise<number> => {
    const result = await guest.get(target)?.(args);
    return result ?? 0;
  };
  const funcs = {
    _CFDataGetBytePtr: () => 0,
    _CFDataGetLength: () => 0,
    _CFDataCreate: () => 0,
    _CFArrayGetCount: () => 0,
    _CFArrayGetValueAtIndex: () => 0,
  };
  const base: CoreGraphicsObjc = {
    funcs,
    retainObject: () => undefined,
    releaseObject: () => undefined,
    stringText: () => "",
    ...objc,
  };
  const objects = new QuartzObjects(cpu, heap, base);
  objects.callGuest = callGuest;
  const functionAddress = (fn: GuestFunction): number => {
    const address = alloc(ALIGN);
    guest.set(address, fn);
    return address;
  };
  const words = (...values: number[]): number => {
    const at = alloc(values.length * ALIGN);
    values.forEach((value, index) => write32(cpu, at + index * ALIGN, value));
    return at;
  };
  const floatArray = (...values: number[]): number => words(...values.map(floatBits));
  const args =
    (...values: number[]): GuestArguments =>
    (index) =>
      values[index] ?? 0;
  return {
    bytes,
    cpu,
    heap,
    objects,
    memory: { allocate: alloc, free: () => undefined },
    functionAddress,
    words,
    floatArray,
    args,
    callGuest,
  };
}
export type QuartzKit = ReturnType<typeof quartzKit>;
