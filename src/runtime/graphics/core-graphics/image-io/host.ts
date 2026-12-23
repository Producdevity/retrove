import type { Eventually } from "../../../ios/libc/files/eventually";
import type { Raster } from "../../../formats/image/types";
import type { TableMemory } from "../quartz-table";
import type { DataConsumerSink } from "../quartz-types";

/** The Objective-C services ImageIO reads and builds dictionaries, data and strings through. */
export interface ImageIoHost {
  /** The entries of a dictionary as key text and value pointer; empty for anything else. */
  entries(pointer: number): ReadonlyArray<readonly [string, number]>;
  /** A property-list value, or undefined when the object is none. */
  value(pointer: number): unknown;
  /** The bytes of an NSData or CFData, or undefined for anything else. */
  dataBytes(pointer: number): Uint8Array | undefined;
  /** Appends to an NSMutableData; false when `pointer` is not one. */
  appendData(pointer: number, bytes: Uint8Array): boolean;
  retain(pointer: number): void;
  /** Comes later when the object's dealloc waits. */
  release(pointer: number): Eventually<void>;
  /** An owned property list (+1) built from plain values. */
  create(value: unknown): number;
  /** An NSString constant that lives as long as the guest. */
  constant(text: string): number;
  /** Replaces a file atomically; false when it cannot be written. */
  writeFile(path: string, bytes: Uint8Array): Promise<boolean>;
}
/** Everything ImageIO needs besides the guest's own arguments. */
export interface ImageIoPlatform {
  readonly host: ImageIoHost;
  readonly memory: TableMemory;
  /** The straight RGBA pixels of a CGImage, undefined for other pointers. */
  image(pointer: number): Raster | undefined;
  createImage(raster: Raster): number;
  /** The red, green and blue of a CGColor as 0 to 1 values. */
  color(pointer: number): readonly [number, number, number] | undefined;
  providerBytes(pointer: number): Uint8Array | undefined;
  readFile(path: string): Promise<Uint8Array | undefined>;
  /** The path of a file NSURL, null for other URLs. */
  urlPath(url: number): Promise<string | null>;
  readonly decode: (bytes: Uint8Array) => Promise<Raster | undefined>;
  /** CGDataConsumers, when the runtime provides them. */
  readonly consumers?: DataConsumerSink | undefined;
}
