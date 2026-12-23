import { expect } from "vite-plus/test";
import { areaOf } from "../image/area";
import type { Color, Picture } from "../image/raster";
import { cropPicture, solid } from "../image/sources";
import { FILTERS } from "../filters/table";
import type { FilterInputs } from "./inputs";

export type Given = Record<string, number | string | readonly number[] | Uint8Array | Picture>;
const isPicture = (value: unknown): value is Picture =>
  typeof value === "object" && value !== null && "render" in value;
const numbersOf = (value: unknown): number[] =>
  Array.isArray(value) ? value.map((each) => Number(each)) : [];
/** Runs a filter with the inputs given and the defaults for the others. */
export function output(name: string, given: Given = {}): Picture {
  const filter = FILTERS.get(name);
  if (!filter) throw new Error(`No filter ${name}`);
  for (const key of Object.keys(given)) expect(filter.inputs, key).toHaveProperty(key);
  const value = (key: string) => given[key] ?? filter.inputs[key]?.default;
  const inputs: FilterInputs = {
    image: (key) => {
      const image = given[key];
      return isPicture(image) ? image : undefined;
    },
    number: (key) => Number(value(key)),
    vector: (key) => numbersOf(value(key)),
    color: (key) => {
      const [r = 0, g = 0, b = 0, a = 1] = numbersOf(value(key));
      return [r, g, b, a];
    },
    transform: (key) => {
      const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = numbersOf(value(key));
      return [a, b, c, d, tx, ty];
    },
    bytes: (key) => {
      const bytes = given[key];
      return bytes instanceof Uint8Array ? bytes : undefined;
    },
    text: (key) => {
      const text = value(key);
      return typeof text === "string" ? text : "";
    },
  };
  const result = filter.output(inputs);
  if (!result) throw new Error(`No output from ${name}`);
  return result;
}
export const PIXEL = areaOf(0, 0, 1, 1);
export const dot = (...color: Color) => cropPicture(solid(color), PIXEL);
const PRECISION = 10_000;
/** The premultiplied channels of a pixel, to four decimals. */
export const pixel = (picture: Picture, x = 0, y = 0) =>
  [...picture.render(areaOf(x, y, 1, 1)).data].map(
    (value) => Math.round(value * PRECISION) / PRECISION + 0,
  );
export const changed = (name: string, color: Color, given: Given = {}) =>
  pixel(output(name, { inputImage: dot(...color), ...given }));
