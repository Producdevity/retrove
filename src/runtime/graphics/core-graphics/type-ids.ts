import type { Imports } from "./context-calls";

/** Distinct CFTypeIDs for the Quartz classes; the runtime has no CF type registry to draw from. */
const FIRST_TYPE_ID = 0x4347;
const TYPES = [
  "Context",
  "Color",
  "ColorSpace",
  "DataProvider",
  "Image",
  "Gradient",
  "Layer",
  "Path",
] as const;

export function typeIdImports(): Imports {
  return Object.fromEntries(
    TYPES.map((name, index) => [`_CG${name}GetTypeID`, () => FIRST_TYPE_ID + index]),
  );
}
