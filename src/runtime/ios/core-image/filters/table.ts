import { colorOutputs } from "../effects/color";
import { compositeOutputs } from "../effects/composite";
import { generatorOutputs } from "../effects/generators";
import type { FilterOutput } from "../effects/inputs";
import { imageOutputs } from "../effects/stylize";
import { tableOutputs } from "../effects/tables";
import entries from "./filter-table.json";

/** What an input holds; it decides the class of its value. */
export const INPUT_CLASSES: Readonly<Record<string, string>> = {
  image: "CIImage",
  number: "NSNumber",
  vector: "CIVector",
  color: "CIColor",
  transform: "NSValue",
  data: "NSData",
  text: "NSString",
  space: "NSObject",
};
export type InputValue = number | string | readonly number[];
export interface InputEntry {
  readonly kind: string;
  /** The end of the attribute type's name, for inputs that have one. */
  readonly type?: string;
  readonly default?: InputValue;
  readonly identity?: InputValue;
  readonly minimum?: number;
  readonly maximum?: number;
  /** The range Apple suggests for a slider. */
  readonly slider?: readonly number[];
}
export interface FilterEntry {
  readonly title: string;
  readonly categories: readonly string[];
  readonly inputs: Readonly<Record<string, InputEntry>>;
}
export interface FilterDefinition extends FilterEntry {
  readonly name: string;
  readonly output: FilterOutput;
}

const OUTPUTS: Readonly<Record<string, FilterOutput>> = {
  ...colorOutputs,
  ...tableOutputs,
  ...imageOutputs,
  ...compositeOutputs,
  ...generatorOutputs,
};
const TABLE: Readonly<Record<string, FilterEntry>> = entries;
/** The filters there are, by name and in alphabetical order. */
export const FILTERS: ReadonlyMap<string, FilterDefinition> = new Map(
  Object.entries(TABLE).flatMap(([name, entry]) => {
    const output = OUTPUTS[name];
    return output ? [[name, { ...entry, name, output }] as const] : [];
  }),
);
