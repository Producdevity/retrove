import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import { WORD_BYTES } from "../../abi/scalars";
import type { FrameworkHost } from "../../frameworks/framework";
import { Argument, type GuestArguments } from "../../objc/host";
import { spriteKitHost, type SkHost } from "../../spritekit/host";
import type { Color, Picture } from "../image/raster";

export const CiClass = {
  Image: "CIImage",
  Filter: "CIFilter",
  Context: "CIContext",
  Color: "CIColor",
  Vector: "CIVector",
  Detector: "CIDetector",
  Feature: "CIFeature",
  FaceFeature: "CIFaceFeature",
} as const;
/** The association policy that keeps a reference until the owner goes. */
const RETAINED = 1;

const HASH_PRIME = 31;
const HASH_SCALE = 65536;

/** What the Core Image objects hold, by their address. */
export interface CoreImage {
  readonly host: SkHost;
  readonly images: Map<number, Picture>;
  readonly colors: Map<number, Color>;
  readonly vectors: Map<number, readonly number[]>;
  /** An autoreleased CIImage; `cls` can be an app's subclass. */
  image(picture: Picture, cls?: number): number;
  color(color: Color): number;
  vector(values: readonly number[]): number;
  /** Core Graphics, which every running app has. */
  graphics(): CoreGraphics;
  /** Keeps `value` for as long as `owner` lives; `linked` finds it again. */
  link(owner: number, value: number): void;
  linked(owner: number): number;
}

export function coreImage({ core, service }: FrameworkHost): CoreImage {
  const host = spriteKitHost(core, service),
    images = new Map<number, Picture>(),
    colors = new Map<number, Color>(),
    vectors = new Map<number, readonly number[]>();
  core.ownership.onDestroy((self) => {
    images.delete(self);
    colors.delete(self);
    vectors.delete(self);
  });
  const make = <Value>(
    values: Map<number, Value>,
    value: Value,
    name: string,
    cls = host.classNamed(name),
  ): number => {
    const self = host.alloc(cls);
    values.set(self, value);
    return host.autorelease(self);
  };
  const { associations } = core.root,
    key = core.memory.zero(WORD_BYTES);
  return {
    host,
    images,
    colors,
    vectors,
    image: (picture, cls) => make(images, picture, CiClass.Image, cls),
    color: (color) => make(colors, color, CiClass.Color),
    vector: (values) => make(vectors, values, CiClass.Vector),
    graphics: () => host.graphics(),
    link(owner, value) {
      const links = associations.get(owner) ?? new Map<number, { value: number; policy: number }>();
      links.set(key, { value: host.retain(value), policy: RETAINED });
      associations.set(owner, links);
    },
    linked: (owner) => associations.get(owner)?.get(key)?.value ?? 0,
  };
}

type Make<Value> = (args: GuestArguments) => Value | undefined | Promise<Value | undefined>;
/**
 * A class method that makes an instance and the initializer that does the same; without a
 * value both answer nil.
 */
export function constructors<Value>(
  { host }: CoreImage,
  className: string,
  values: Map<number, Value>,
  selectors: { readonly make?: string; readonly initialize?: string },
  value: Make<Value>,
): void {
  if (selectors.make)
    host.method(className, true, selectors.make, async (cls, args) => {
      const made = await value(args);
      if (made === undefined) return 0;
      const self = host.alloc(cls);
      values.set(self, made);
      return host.autorelease(self);
    });
  if (selectors.initialize)
    host.method(className, false, selectors.initialize, async (self, args) => {
      const made = await value(args);
      if (made !== undefined) {
        values.set(self, made);
        return self;
      }
      await host.release(self);
      return 0;
    });
}
/** Copying, equality and hashing of a class whose instances never change. */
export function immutableValues(
  { host }: CoreImage,
  className: string,
  values: ReadonlyMap<number, readonly number[]>,
): void {
  for (const selector of ["copy", "copyWithZone:"])
    host.method(className, false, selector, (self) => host.retain(self));
  host.method(className, false, "isEqual:", (self, args) => {
    const own = values.get(self),
      other = values.get(args(Argument.First));
    if (!own || !other) return Number(self === args(Argument.First));
    return Number(own.length === other.length && own.every((value, at) => value === other[at]));
  });
  host.method(
    className,
    false,
    "hash",
    (self) =>
      (values.get(self) ?? []).reduce(
        (hash, value) => Math.imul(hash, HASH_PRIME) ^ (value * HASH_SCALE),
        1,
      ) >>> 0,
  );
}

/** A number as `%g` prints a CGFloat. */
const DIGITS = 6;
export const numberText = (value: number): string => String(Number(value.toPrecision(DIGITS)));
/** The numbers in a string, whatever is between them. */
export const numbersIn = (text: string): number[] =>
  (text.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/giu) ?? []).map((part) =>
    Math.fround(Number(part)),
  );
