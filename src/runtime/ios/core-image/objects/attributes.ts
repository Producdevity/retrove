import type { FilterDefinition, InputEntry } from "../filters/table";
import { INPUT_CLASSES } from "../filters/table";
import { boxed } from "./filter-values";
import { CiClass, type CoreImage } from "./host";

export const Attribute = {
  Class: "CIAttributeClass",
  Default: "CIAttributeDefault",
  DisplayName: "CIAttributeDisplayName",
  FilterCategories: "CIAttributeFilterCategories",
  FilterDisplayName: "CIAttributeFilterDisplayName",
  FilterName: "CIAttributeFilterName",
  Identity: "CIAttributeIdentity",
  Maximum: "CIAttributeMax",
  Minimum: "CIAttributeMin",
  Name: "CIAttributeName",
  SliderMaximum: "CIAttributeSliderMax",
  SliderMinimum: "CIAttributeSliderMin",
  Type: "CIAttributeType",
} as const;
export const CATEGORY_PREFIX = "CICategory";

/** An autoreleased NSDictionary, without the entries that have no value. */
async function dictionary(
  { host }: CoreImage,
  pairs: readonly (readonly [string, number])[],
): Promise<number> {
  const result = await host.object(host.classNamed("NSMutableDictionary"), "dictionary");
  for (const [key, value] of pairs)
    if (value) await host.send(result, "setObject:forKey:", [value, host.string(key)]);
  return result;
}
/** `inputCorrectionLevel` as `Correction Level`. */
const inputTitle = (key: string): string =>
  key.replace(/^input/u, "").replace(/(?<=[a-z])(?=[A-Z])/gu, " ");

async function inputAttributes(ci: CoreImage, key: string, entry: InputEntry): Promise<number> {
  const { host } = ci;
  const [low, high] = entry.slider ?? [];
  const value = (number: InputEntry["default"]) => boxed(ci, entry, number);
  return dictionary(ci, [
    [Attribute.Class, host.string(INPUT_CLASSES[entry.kind] ?? "NSObject")],
    [Attribute.Name, host.string(key)],
    [Attribute.DisplayName, host.string(inputTitle(key))],
    [Attribute.Type, entry.type ? host.string(`${Attribute.Type}${entry.type}`) : 0],
    [Attribute.Default, await value(entry.default)],
    [Attribute.Identity, await value(entry.identity)],
    [Attribute.Minimum, await value(entry.minimum)],
    [Attribute.Maximum, await value(entry.maximum)],
    [Attribute.SliderMinimum, await value(low)],
    [Attribute.SliderMaximum, await value(high)],
  ]);
}
/** What `-[CIFilter attributes]` says about a filter and each of its inputs. */
export async function filterAttributes(
  ci: CoreImage,
  { name, title, categories, inputs }: FilterDefinition,
): Promise<number> {
  const { host } = ci,
    entries: (readonly [string, number])[] = [
      [Attribute.FilterName, host.string(name)],
      [Attribute.FilterDisplayName, host.string(title)],
      [
        Attribute.FilterCategories,
        host.array(categories.map((category) => host.string(`${CATEGORY_PREFIX}${category}`))),
      ],
    ];
  for (const [key, entry] of Object.entries(inputs))
    entries.push([key, await inputAttributes(ci, key, entry)]);
  entries.push([
    "outputImage",
    await dictionary(ci, [
      [Attribute.Class, host.string(CiClass.Image)],
      [Attribute.Name, host.string("outputImage")],
    ]),
  ]);
  return dictionary(ci, entries);
}
