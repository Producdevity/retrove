import { arrayItems, type PdfObject, type Resolver } from "../file/objects";

const BLENDS: ReadonlyMap<string, GlobalCompositeOperation> = new Map([
  ["Normal", "source-over"],
  ["Compatible", "source-over"],
  ["Multiply", "multiply"],
  ["Screen", "screen"],
  ["Overlay", "overlay"],
  ["Darken", "darken"],
  ["Lighten", "lighten"],
  ["ColorDodge", "color-dodge"],
  ["ColorBurn", "color-burn"],
  ["HardLight", "hard-light"],
  ["SoftLight", "soft-light"],
  ["Difference", "difference"],
  ["Exclusion", "exclusion"],
  ["Hue", "hue"],
  ["Saturation", "saturation"],
  ["Color", "color"],
  ["Luminosity", "luminosity"],
]);
/** The canvas operation of a /BM entry, a name or a list of names to try in order. */
export function blendMode(
  resolver: Resolver,
  entry: PdfObject | undefined,
): GlobalCompositeOperation | undefined {
  if (!entry) return undefined;
  const found = resolver.resolve(entry);
  for (const item of arrayItems(resolver, found) ?? [found]) {
    const blend = item.kind === "name" ? BLENDS.get(item.value) : undefined;
    if (blend) return blend;
  }
  return "source-over";
}
/** The PDF name of a canvas operation; undefined when PDF has no such mode. */
export const blendName = (operation: GlobalCompositeOperation): string | undefined =>
  [...BLENDS].find(([, blend]) => blend === operation)?.[0];
