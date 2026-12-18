import { floatFromBits } from "../../abi/scalars";
import type { Insets, Size } from "./flow";
import type { CollectionHost } from "./host";
import { INSET_WORDS, Key, SIZE_WORDS } from "./names";

export interface DecodedFlow {
  itemSize?: Size;
  header?: Size;
  footer?: Size;
  inset?: Insets;
  lineSpacing?: number;
  itemSpacing?: number;
  direction?: number;
}

/** The properties of a flow layout archived in a nib or storyboard; absent keys are left out. */
export async function decodeFlow(host: CollectionHost, coder: number): Promise<DecodedFlow> {
  const has = async (key: string) =>
      Boolean(await host.send(coder, "containsValueForKey:", [host.string(key)])),
    words = async (selector: string, key: string, count: number) =>
      (await has(key))
        ? (await host.sendStructure(coder, selector, [host.string(key)], count)).map(floatFromBits)
        : [],
    size = async (key: string): Promise<Size | undefined> => {
      const [width, height] = await words("decodeCGSizeForKey:", key, SIZE_WORDS);
      return width === undefined || height === undefined ? undefined : [width, height];
    },
    real = async (key: string) => {
      if (!(await has(key))) return undefined;
      const value = await host.send(coder, "decodeFloatForKey:", [host.string(key)]);
      return typeof value === "number" ? floatFromBits(value) : undefined;
    };
  const [top, left, bottom, right] = await words(
      "decodeUIEdgeInsetsForKey:",
      Key.SectionInset,
      INSET_WORDS,
    ),
    result: DecodedFlow = {};
  const itemSize = await size(Key.ItemSize),
    header = await size(Key.HeaderSize),
    footer = await size(Key.FooterSize),
    lineSpacing = await real(Key.LineSpacing),
    itemSpacing = await real(Key.ItemSpacing);
  if (itemSize) result.itemSize = itemSize;
  if (header) result.header = header;
  if (footer) result.footer = footer;
  if (lineSpacing !== undefined) result.lineSpacing = lineSpacing;
  if (itemSpacing !== undefined) result.itemSpacing = itemSpacing;
  if (top !== undefined && left !== undefined && bottom !== undefined && right !== undefined)
    result.inset = [top, left, bottom, right];
  if (await has(Key.Direction)) {
    const value = await host.send(coder, "decodeIntegerForKey:", [host.string(Key.Direction)]);
    if (typeof value === "number") result.direction = value | 0;
  }
  return result;
}
