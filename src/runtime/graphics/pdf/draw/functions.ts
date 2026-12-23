import { numberItems, type Fields, fieldsOf, type PdfObject, type Resolver } from "../file/objects";
import type { PdfDocument } from "../file/document";
import { calculator } from "./calculator";

/** A PDF function: the outputs for the inputs. */
export type PdfFunction = (inputs: readonly number[]) => number[];
const Kind = { Sampled: 0, Exponential: 2, Stitching: 3, Calculator: 4 } as const;
const PAIR = 2;
const MAX_DEPTH = 8;
const MAX_INPUTS = 4;
const BYTE_BITS = 8;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Holds each value to its [low, high] pair. */
const clampAll = (values: readonly number[], bounds: readonly number[] | undefined) =>
  bounds
    ? values
        .slice(0, bounds.length / PAIR)
        .map((value, index) =>
          clamp(value, bounds[index * PAIR] ?? -Infinity, bounds[index * PAIR + 1] ?? Infinity),
        )
    : [...values];
const interpolate = (x: number, from: number, to: number, low: number, high: number) =>
  to === from ? low : low + ((x - from) * (high - low)) / (to - from);

function exponential(fields: Fields): PdfFunction {
  const start = fields.numbers("C0") ?? [0],
    end = fields.numbers("C1") ?? [1],
    power = fields.number("N") ?? 1;
  return ([x = 0]) => {
    const share = power === 1 ? x : x ** power;
    return start.map((value, index) => value + share * ((end[index] ?? 0) - value));
  };
}

function stitching(document: PdfDocument, fields: Fields, depth: number): PdfFunction | undefined {
  const parts = fields.array("Functions")?.map((item) => createFunction(document, item, depth + 1)),
    bounds = fields.numbers("Bounds") ?? [],
    encode = fields.numbers("Encode") ?? [],
    [from = 0, to = 1] = fields.numbers("Domain") ?? [];
  if (!parts?.length || parts.includes(undefined)) return undefined;
  return ([x = 0]) => {
    const above = bounds.findIndex((bound) => x < bound);
    const index = above < 0 ? Math.min(bounds.length, parts.length - 1) : above;
    const low = index ? (bounds[index - 1] ?? from) : from,
      high = bounds[index] ?? to;
    const input = interpolate(
      x,
      low,
      high,
      encode[index * PAIR] ?? 0,
      encode[index * PAIR + 1] ?? 1,
    );
    return parts[index]?.([input]) ?? [];
  };
}

/** The samples of a table as numbers from 0 to 1. */
function sampleReader(data: Uint8Array, bits: number): (index: number) => number {
  const highest = PAIR ** bits - 1;
  return (index) => {
    let value = 0,
      at = index * bits;
    for (let left = bits; left > 0;) {
      const offset = at % BYTE_BITS,
        taken = Math.min(left, BYTE_BITS - offset);
      const byte = data[Math.floor(at / BYTE_BITS)] ?? 0;
      value = value * (1 << taken) + ((byte >> (BYTE_BITS - offset - taken)) & ((1 << taken) - 1));
      at += taken;
      left -= taken;
    }
    return value / highest;
  };
}
function sampled(
  fields: Fields,
  data: Uint8Array,
  domain: readonly number[],
  range: readonly number[],
): PdfFunction | undefined {
  const size = fields.numbers("Size"),
    bits = fields.number("BitsPerSample") ?? BYTE_BITS;
  if (!size?.length || size.length > MAX_INPUTS || size.some((count) => count < 1))
    return undefined;
  const encode = fields.numbers("Encode") ?? size.flatMap((count) => [0, count - 1]),
    decode = fields.numbers("Decode") ?? range,
    outputs = range.length / PAIR,
    sample = sampleReader(data, bits);
  return (inputs) => {
    const places = size.map((count, index) => {
      const low = index * PAIR;
      const place = interpolate(
        inputs[index] ?? 0,
        domain[low] ?? 0,
        domain[low + 1] ?? 1,
        encode[low] ?? 0,
        encode[low + 1] ?? count - 1,
      );
      return clamp(place, 0, count - 1);
    });
    const totals = Array.from({ length: outputs }, () => 0);
    // Every corner of the cell around the point, weighted by how near it is.
    for (let corner = 0; corner < 1 << size.length; corner++) {
      let weight = 1,
        index = 0,
        stride = 1;
      places.forEach((place, dimension) => {
        const base = Math.floor(place),
          upper = (corner >> dimension) & 1;
        weight *= upper ? place - base : 1 - (place - base);
        index += Math.min(base + upper, (size[dimension] ?? 1) - 1) * stride;
        stride *= size[dimension] ?? 1;
      });
      if (weight)
        for (let output = 0; output < outputs; output++)
          totals[output] = (totals[output] ?? 0) + weight * sample(index * outputs + output);
    }
    return totals.map((value, output) => {
      const low = decode[output * PAIR] ?? 0;
      return low + value * ((decode[output * PAIR + 1] ?? 1) - low);
    });
  };
}

/** The function an object describes; undefined when it is damaged. */
export function createFunction(
  document: PdfDocument,
  object: PdfObject,
  depth = 0,
): PdfFunction | undefined {
  const fields = fieldsOf(document, object);
  if (!fields || depth > MAX_DEPTH) return undefined;
  const domain = fields.numbers("Domain"),
    range = fields.numbers("Range");
  const found = document.resolve(object);
  const data = found.kind === "stream" ? document.data(found)?.bytes : undefined;
  const body = ((): PdfFunction | undefined => {
    switch (fields.number("FunctionType")) {
      case Kind.Exponential:
        return exponential(fields);
      case Kind.Stitching:
        return stitching(document, fields, depth);
      case Kind.Sampled:
        return data && domain && range ? sampled(fields, data, domain, range) : undefined;
      case Kind.Calculator:
        return data && range ? calculator(data, range.length / PAIR) : undefined;
      default:
        return undefined;
    }
  })();
  return body && ((inputs) => clampAll(body(clampAll(inputs, domain)), range));
}

/** One function with all outputs, or an array of functions with one output each. */
export function createFunctions(document: PdfDocument, object: PdfObject): PdfFunction | undefined {
  const found = document.resolve(object);
  if (found.kind !== "array") return createFunction(document, found);
  const parts = found.items.map((item) => createFunction(document, item));
  if (!parts.length || parts.includes(undefined)) return undefined;
  return (inputs) => parts.flatMap((part) => part?.(inputs) ?? []);
}
export const matrixOf = (
  resolver: Resolver,
  object: PdfObject,
): [number, number, number, number, number, number] => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = numberItems(resolver, object) ?? [];
  return [a, b, c, d, e, f];
};
