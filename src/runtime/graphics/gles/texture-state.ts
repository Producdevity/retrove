import { hasBlit } from "../gl-parameters";
import { Gles } from "./constants";
import type { GlesContext } from "./context";

export const TextureTarget = { TwoD: 0x0de1, CubeMap: 0x8513 } as const;
const CubeFace = { First: 0x8515, Last: 0x851a } as const;
const TEXTURE0 = 0x84c0;
const TEXTURE_UNITS = 32;
const FACES = 6;
const DEFAULT_MAX_LEVEL = 1000;
export const CUBE_FACES: readonly number[] = Array.from(
  { length: FACES },
  (_, face) => CubeFace.First + face,
);
export const Filter = {
  Nearest: 0x2600,
  Linear: 0x2601,
  NearestMipmapNearest: 0x2700,
  LinearMipmapNearest: 0x2701,
  NearestMipmapLinear: 0x2702,
  LinearMipmapLinear: 0x2703,
} as const;
export const TextureParameter = {
  MagFilter: 0x2800,
  MinFilter: 0x2801,
  WrapS: 0x2802,
  WrapT: 0x2803,
  GenerateMipmap: 0x8191,
  MaxLevel: 0x813d,
  CompareMode: 0x884c,
  CompareFunction: 0x884d,
  Anisotropy: 0x84fe,
  ImmutableFormat: 0x912f,
  CropRectangle: 0x8b9d,
} as const;
export type Rectangle = [number, number, number, number];

/** What the host keeps about a guest texture, so that no draw or upload has to ask the driver. */
export interface TextureRecord {
  target: number;
  /** Size of level 0; zero until an image is specified. */
  width: number;
  height: number;
  /** The guest's base format, such as GL_RGBA. */
  format: number;
  /** The format given to glTexStorage2DEXT, or zero. */
  storage: number;
  /** Levels of an immutable texture, or zero for a mutable one. */
  immutableLevels: number;
  /** The size of each level that has an image. */
  readonly levels: Map<number, readonly [number, number]>;
  /** Whether it can be sampled, or undefined until someone asks again. */
  complete: boolean | undefined;
  /** Whether level 0 came as PVRTC that the host decoded, which every level must then follow. */
  decoded: boolean;
  /** The blocks of each level of native PVRTC storage, which no framebuffer could read back. */
  blocks: Map<number, Uint8Array> | undefined;
  minFilter: number;
  magFilter: number;
  compareMode: number;
  maxLevel: number;
  /** GL_GENERATE_MIPMAP of OpenGL ES 1.1. */
  generateMipmap: boolean;
  /** GL_TEXTURE_CROP_RECT_OES. */
  crop: Rectangle;
}
export const newRecord = (target: number): TextureRecord => ({
  target,
  width: 0,
  height: 0,
  format: Gles.Rgba,
  storage: 0,
  immutableLevels: 0,
  levels: new Map(),
  complete: undefined,
  decoded: false,
  blocks: undefined,
  minFilter: Filter.NearestMipmapLinear,
  magFilter: Filter.Linear,
  compareMode: 0,
  maxLevel: DEFAULT_MAX_LEVEL,
  generateMipmap: false,
  crop: [0, 0, 0, 0],
});

export const isDepthFormat = (format: number): boolean =>
  format === Gles.DepthComponent || format === Gles.DepthStencil;
const isMipmapped = (filter: number): boolean => filter >= Filter.NearestMipmapNearest;
/** The levels a complete mipmap of this size has. */
export const levelCount = (width: number, height: number): number =>
  Math.floor(Math.log2(Math.max(width, height, 1))) + 1;

/** The last level to sample: native PVRTC storage is mutable to the driver, which may want more. */
export const lastLevel = ({ maxLevel, immutableLevels }: TextureRecord): number =>
  immutableLevels ? Math.min(maxLevel, immutableLevels - 1) : maxLevel;

export const mipSize = (size: number, level: number): number => Math.max(1, size >> level);

function hasLevels(record: TextureRecord): boolean {
  const { width, height, levels, maxLevel } = record;
  if (!width || !height) return false;
  if (!isMipmapped(record.minFilter) || record.immutableLevels) return true;
  const last = Math.min(levelCount(width, height) - 1, maxLevel);
  for (let level = 1; level <= last; level++) {
    const size = levels.get(level);
    if (size?.[0] !== mipSize(width, level) || size[1] !== mipSize(height, level)) return false;
  }
  return true;
}
/** Whether OpenGL ES 1.1 would texture with it; an incomplete texture disables its unit. */
export const isComplete = (record: TextureRecord): boolean =>
  (record.complete ??= hasLevels(record));

/** WebGL 2 samples depth without a comparison only through nearest filters. */
function unfiltered(filter: number): number {
  return isMipmapped(filter) ? Filter.NearestMipmapNearest : Filter.Nearest;
}
const cubeTarget = (target: number): number =>
  target >= CubeFace.First && target <= CubeFace.Last ? TextureTarget.CubeMap : target;

/** Texture bindings and per-texture state as the guest set them. */
export class TextureStates {
  readonly #records = new Map<number, TextureRecord>();
  readonly #defaults = new Map<number, TextureRecord>();
  readonly #objects = new Map<number, WebGLTexture>();
  readonly #bindings = new Map<number, number>();
  #unit = 0;
  constructor(private readonly host: GlesContext) {}

  activate(texture: number): void {
    this.#unit = Math.max(0, Math.min(TEXTURE_UNITS - 1, texture - TEXTURE0));
  }
  bind(target: number, name: number): void {
    this.#bindings.set(this.#slot(target), name);
    if (name && !this.#records.has(name)) this.#records.set(name, newRecord(target));
  }
  /** The name bound to a target of the active unit; cube faces share one binding. */
  name(target: number): number {
    return this.#bindings.get(this.#slot(target)) ?? 0;
  }
  /** The state of the bound texture; name zero is a texture of its own for each target. */
  bound(target: number): TextureRecord {
    const name = this.name(target);
    if (name) return this.record(name, cubeTarget(target));
    return this.#default(cubeTarget(target));
  }
  /** The two-dimensional texture of a unit. */
  unit(unit: number): TextureRecord {
    const name = this.#bindings.get(unit) ?? 0;
    return name ? this.record(name) : this.#default(TextureTarget.TwoD);
  }
  find(name: number): TextureRecord | undefined {
    return name ? this.#records.get(name) : this.#defaults.get(TextureTarget.TwoD);
  }
  record(name: number, target: number = TextureTarget.TwoD): TextureRecord {
    let record = this.#records.get(name);
    if (!record) this.#records.set(name, (record = newRecord(target)));
    return record;
  }
  /** Deleting a bound texture binds zero in its place. */
  forget(name: number): void {
    this.#records.delete(name);
    for (const [slot, bound] of this.#bindings) if (bound === name) this.#bindings.set(slot, 0);
  }
  /** WebGL has no texture named zero to upload to, so the host keeps one per target. */
  defaultObject(target: number): WebGLTexture | null {
    return this.#objects.get(cubeTarget(target)) ?? null;
  }
  ensureObject(target: number): void {
    const key = cubeTarget(target);
    if (this.name(target)) return;
    // Deleting a bound texture leaves the driver without this object.
    const gl = this.host.gl(),
      object = this.#objects.get(key) ?? gl.createTexture();
    if (!object) return;
    this.#objects.set(key, object);
    gl.bindTexture(key, object);
  }
  /** Gives the driver the guest's binding again. */
  rebind(target: number, name = this.name(target)): void {
    const object = name ? this.host.handles.getTexture(name) : this.defaultObject(target);
    this.host.gl().bindTexture(cubeTarget(target), object);
  }
  /** Runs `use` with `name` bound to the target, whatever the guest has bound by now. */
  withBound(target: number, name: number, use: () => void): void {
    const current = this.name(target);
    if (current === name) {
      use();
      return;
    }
    const slot = this.#slot(target);
    this.rebind(target, name);
    this.#bindings.set(slot, name);
    use();
    this.#bindings.set(slot, current);
    this.rebind(target);
  }
  /** Whether `object` is the host's stand-in for texture zero. */
  isDefault(object: unknown): boolean {
    for (const known of this.#objects.values()) if (known === object) return true;
    return false;
  }

  /** Records an image the guest specified, and applies what its format needs. */
  specified(target: number, level: number, width: number, height: number, format: number): void {
    const record = this.bound(target);
    if (level === 0) {
      record.width = width;
      record.height = height;
      const depth = isDepthFormat(record.format);
      record.format = format;
      if (depth !== isDepthFormat(format)) this.applyFilters(target);
    }
    record.levels.set(level, [width, height]);
    record.complete = undefined;
  }
  /** After every change of level 0, GL_GENERATE_MIPMAP rebuilds the levels below it. */
  baseChanged(target: number, level: number): void {
    const record = this.bound(target);
    if (level !== 0 || !record.generateMipmap || !record.width) return;
    this.host.gl().generateMipmap(cubeTarget(target));
    this.mipmapped(target);
  }
  /** Records that every level below the first follows from it. */
  mipmapped(target: number): void {
    const record = this.bound(target),
      { width, height } = record;
    for (let level = 0; level < levelCount(width, height); level++)
      record.levels.set(level, [mipSize(width, level), mipSize(height, level)]);
    record.complete = undefined;
  }
  /** Gives the driver the filters it can sample the bound texture with, or only `parameter`. */
  applyFilters(target: number, parameter?: number): void {
    const record = this.bound(target),
      gl = this.host.gl(),
      raw = isDepthFormat(record.format) && !record.compareMode && hasBlit(gl);
    for (const [name, filter] of [
      [TextureParameter.MinFilter, record.minFilter],
      [TextureParameter.MagFilter, record.magFilter],
    ] as const)
      if (parameter === undefined || parameter === name)
        gl.texParameteri(cubeTarget(target), name, raw ? unfiltered(filter) : filter);
    record.complete = undefined;
  }
  #default(target: number): TextureRecord {
    let record = this.#defaults.get(target);
    if (!record) this.#defaults.set(target, (record = newRecord(target)));
    return record;
  }
  #slot(target: number): number {
    return cubeTarget(target) === TextureTarget.CubeMap ? -1 - this.#unit : this.#unit;
  }
}
