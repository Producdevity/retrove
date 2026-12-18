import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { BitmapContext, RasterContext } from "./bitmap-context";
import type { CoreTextHost } from "../core-text/host";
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
}
/** Reference-counted tables the object table consults before its own entries. */
export interface HandleTable {
  has(pointer: number): boolean;
  retain(pointer: number): number;
  release(pointer: number): Promise<void> | void;
  refs(pointer: number): number | undefined;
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
}
type ContextOptions = Partial<Pick<ContextObject, "bitmap" | "imageScale" | "release">>;
/** A fresh drawing context object for `canvas`. */
export function contextObject(canvas: RasterContext, options: ContextOptions = {}): NewObject {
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
    ...options,
  };
}
export interface SpaceObject {
  readonly kind: "space";
  refs: number;
  components: number;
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
