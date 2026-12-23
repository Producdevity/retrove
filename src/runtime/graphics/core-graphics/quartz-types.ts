import type { RGBA } from "./colors/model";
import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { AffineTransform } from "./affine";
import type { BitmapContext, RasterContext } from "./bitmap-context";
import type { CoreTextHost } from "../core-text/host";
import type { InstalledFonts } from "../fonts/installed";
import type { ImageIoHost } from "./image-io/host";
import type { ImageMetadata } from "./image-metadata";
import type { Segment } from "./paths";

export type Bounds = [number, number, number, number];
export interface QuartzHeap {
  zero(size: number): number;
  free(pointer: number): void;
}
export interface CoreGraphicsObjc {
  currentThreadId?(): number;
  readonly funcs: {
    _CFDataGetBytePtr(args: GuestArguments): number;
    _CFDataGetLength(args: GuestArguments): number;
    _CFDataCreate(args: GuestArguments): number;
    _CFArrayGetCount(args: GuestArguments): number;
    _CFArrayGetValueAtIndex(args: GuestArguments): number;
  };
  retainObject(pointer: number): unknown;
  releaseObject(pointer: number): unknown;
  stringText(pointer: number): string;
  /** Dictionaries, data and strings for ImageIO; absent when the host has none. */
  readonly imageIo?: ImageIoHost;
  readonly coreText?: CoreTextHost;
  /** The fonts the app declared or registered; none when the host has no such list. */
  readonly fonts?: InstalledFonts;
}
/** Reference-counted tables the object table consults before its own entries. */
export interface HandleTable {
  has(pointer: number): boolean;
  retain(pointer: number): number;
  release(pointer: number): Promise<void> | void;
  refs(pointer: number): number | undefined;
}
/** Somewhere CGImageDestination and other writers can send their bytes. */
export interface DataConsumerSink {
  has(pointer: number): boolean;
  retain(pointer: number): number;
  release(pointer: number): Promise<void> | void;
  write(pointer: number, bytes: Uint8Array): Promise<boolean>;
}
/** A guest function to call with `info` once the object it belongs to is gone. */
export interface ReleaseCallback {
  readonly callback: number;
  readonly info: number;
}
/** What CGContextBeginTransparencyLayer replaced the canvas with. */
export interface TransparencyLayer {
  readonly parent: RasterContext;
  readonly saves: number;
}
export interface ContextObject {
  readonly kind: "context";
  refs: number;
  canvas: RasterContext;
  saves: number;
  antialias: boolean;
  bounds: Bounds | null;
  bitmap?: BitmapContext;
  /** Pixels per point of a UIGraphicsBeginImageContext context. */
  imageScale?: number;
  /** The current path in canvas pixels, with arcs already turned into curves. */
  path: Segment[];
  /** The visible box in canvas pixels, or null while the whole surface shows. */
  clip: Bounds | null;
  clipStack: (Bounds | null)[];
  interpolation: number;
  layers: TransparencyLayer[];
  /** Called with the bitmap's data when a CGBitmapContextCreateWithData context goes away. */
  release?: ReleaseCallback;
  /** Called when the context goes away, for contexts that write what was drawn. */
  close?: () => Promise<void>;
  /** The surface of a transparency layer, for contexts that do not draw pixels. */
  newLayer?: () => RasterContext;
  /** The canvas transform when the context was created: the base space patterns are placed in. */
  base: AffineTransform;
  /** CGContextSetPatternPhase, a translation in base space. */
  phase: readonly [number, number];
  phaseStack: (readonly [number, number])[];
  /** The color spaces last set for filling and stroking; 0 until the guest sets one. */
  fillSpace: number;
  strokeSpace: number;
}
type ContextOptions = Partial<
  Pick<ContextObject, "bitmap" | "imageScale" | "release" | "close" | "newLayer">
>;
/** A fresh drawing context object for `canvas`. */
export function contextObject(canvas: RasterContext, options: ContextOptions = {}): NewObject {
  const { a, b, c, d, e, f } = canvas.getTransform();
  return {
    kind: "context",
    canvas,
    saves: 0,
    antialias: true,
    bounds: null,
    path: [],
    clip: null,
    clipStack: [],
    interpolation: 0,
    layers: [],
    base: [a, b, c, d, e, f],
    phase: [0, 0],
    phaseStack: [],
    fillSpace: 0,
    strokeSpace: 0,
    ...options,
  };
}
/** A color space that is not plain gray or RGB. */
export type SpaceModel = "cmyk" | "indexed" | "lab" | "pattern";
/** What the values of a color space, alpha last, look like on the screen. */
export type ColorConversion = (values: readonly number[]) => RGBA;
export interface SpaceObject {
  readonly kind: "space";
  refs: number;
  components: number;
  readonly model?: SpaceModel;
  /** The conversion of every space that is not gray or RGB; a pattern has none. */
  readonly toRgba?: ColorConversion;
  /** The least and greatest value of each component, where they are not 0 and 1. */
  readonly ranges?: readonly number[];
  /** The colors of an indexed space, in the bytes of its base. */
  readonly table?: Uint8Array;
  /** The ICC profile the space was made from. */
  readonly profile?: Uint8Array;
  /** The retained color space of a table, or the one an uncolored pattern paints through. */
  readonly base?: number;
}
/** Guest memory a CGDataProviderCreateWithData provider reads, and what to call when it goes. */
export interface ProviderMemory {
  readonly address: number;
  readonly size: number;
  readonly info: number;
  readonly release: number;
}
export interface ProviderObject {
  readonly kind: "provider";
  refs: number;
  /** The CFData behind the provider, or 0 for the other kinds. */
  data: number;
  memory?: ProviderMemory;
  /** Bytes the provider owns, such as the pixels of a decoded image. */
  bytes?: Uint8Array;
  /** Called with `info` when a provider made from callbacks goes away. */
  release?: ReleaseCallback;
}
/** Where a provider-backed image's pixels come from until they are decoded. */
export interface ImageSource {
  readonly provider: number;
  readonly components: number;
  readonly decode: number[] | undefined;
  readonly little: boolean;
}
export interface ImageObject extends ImageMetadata {
  readonly kind: "image";
  refs: number;
  source?: ImageSource;
  rgba?: Uint8ClampedArray;
  /** CGImageGetDataProvider's provider for pixels that were not decoded from one. */
  dataProvider?: number;
  /** An image mask: its alpha channel marks where the fill color paints. */
  isMask?: boolean;
}
export type QuartzObject = ContextObject | SpaceObject | ProviderObject | ImageObject;
type Without<T> = T extends unknown ? Omit<T, "refs"> : never;
export type NewObject = Without<QuartzObject>;

export function floatWords(args: GuestArguments, first: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => floatFromBits(args(first + index)));
}
