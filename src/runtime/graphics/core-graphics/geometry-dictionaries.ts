import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import type { ImageIoHost } from "./image-io/host";
import { storeFloats } from "./struct-store";

interface DictionaryHost {
  /** Dictionaries and numbers; absent when the host has no Foundation to build them with. */
  readonly imageIo: ImageIoHost | undefined;
  write(address: number, bytes: Uint8Array): void;
}
const Keys = {
  point: ["X", "Y"],
  size: ["Width", "Height"],
  rect: ["X", "Y", "Width", "Height"],
} as const;
type Shape = keyof typeof Keys;

/** CGPoint, CGSize and CGRect to and from the CFDictionary Quartz uses for them. */
export function geometryDictionaryImports(host: DictionaryHost): Imports {
  const create =
    (shape: Shape): Imports[string] =>
    (a: GuestArguments) => {
      if (!host.imageIo) return 0;
      const entries = Keys[shape].map(
        (key, index) => [key, Math.fround(floatFromBits(a(index)))] as const,
      );
      return host.imageIo.create(Object.fromEntries(entries));
    };
  const read =
    (shape: Shape): Imports[string] =>
    (a: GuestArguments) => {
      const { imageIo } = host;
      if (!imageIo || !a(0)) return 0;
      const entries = new Map(imageIo.entries(a(0)));
      const values = Keys[shape].map((key) => {
        const pointer = entries.get(key);
        const value = pointer === undefined ? undefined : imageIo.value(pointer);
        return typeof value === "number" ? value : undefined;
      });
      if (values.some((value) => value === undefined)) return 0;
      if (a(1)) storeFloats(host, a(1), values.map(Number));
      return 1;
    };
  return {
    _CGPointCreateDictionaryRepresentation: create("point"),
    _CGSizeCreateDictionaryRepresentation: create("size"),
    _CGRectCreateDictionaryRepresentation: create("rect"),
    _CGPointMakeWithDictionaryRepresentation: read("point"),
    _CGSizeMakeWithDictionaryRepresentation: read("size"),
    _CGRectMakeWithDictionaryRepresentation: read("rect"),
  };
}
