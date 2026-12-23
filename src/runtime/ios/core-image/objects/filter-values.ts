import type { AffineTransform } from "../../../graphics/core-graphics/affine";
import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import type { FilterInputs } from "../effects/inputs";
import type { FilterDefinition, InputEntry, InputValue } from "../filters/table";
import type { Color, Picture } from "../image/raster";
import type { CoreImage } from "./host";

const TRANSFORM_ENCODING = "{CGAffineTransform=ffffff}";
const TRANSFORM_FLOATS = 6;

export type Value = Picture | Uint8Array | InputValue;
const isNumbers = (value: Value | undefined): value is readonly number[] => Array.isArray(value);
const colorOf = ([red = 0, green = 0, blue = 0, alpha = 1]: readonly number[]): Color => [
  red,
  green,
  blue,
  alpha,
];
const transformOf = ([
  a = 1,
  b = 0,
  c = 0,
  d = 1,
  tx = 0,
  ty = 0,
]: readonly number[]): AffineTransform => [a, b, c, d, tx, ty];

async function transformIn(
  { host }: CoreImage,
  value: number,
): Promise<readonly number[] | undefined> {
  const { memory, guest } = host.core;
  if (!host.isKind(value, "NSValue")) return undefined;
  const type = await host.object(value, "objCType");
  // Compilers name the structure or leave a question mark, but the fields are the same.
  if (!type || !memory.cString(type).endsWith("=ffffff}")) return undefined;
  const buffer = memory.zero(TRANSFORM_FLOATS * WORD_BYTES);
  try {
    await host.send(value, "getValue:", [buffer]);
    return Array.from({ length: TRANSFORM_FLOATS }, (_, index) =>
      floatFromBits(memory.read(buffer + index * WORD_BYTES)),
    );
  } finally {
    guest.heap.free(buffer);
  }
}
/** What an app's object means for an input, or undefined when it has the wrong class. */
async function readValue(ci: CoreImage, kind: string, value: number): Promise<Value | undefined> {
  const { host } = ci;
  switch (kind) {
    case "image":
      return ci.images.get(value);
    case "color":
      return ci.colors.get(value);
    case "vector":
      return ci.vectors.get(value);
    case "transform":
      return ci.vectors.get(value) ?? transformIn(ci, value);
    case "number":
      return host.isKind(value, "NSNumber")
        ? Number(host.core.late.foundation().unbox(value))
        : undefined;
    case "data":
      return host.isKind(value, "NSData") ? host.core.data.contents(value).slice() : undefined;
    case "text":
      return host.isKind(value, "NSString") ? host.text(value) : undefined;
    default:
      return undefined;
  }
}
/** What the inputs of a filter hold, by their keys. */
export type InputValues = ReadonlyMap<string, Value | undefined>;
export async function inputValues(
  ci: CoreImage,
  { inputs }: FilterDefinition,
  set: ReadonlyMap<string, number>,
): Promise<InputValues> {
  const values = new Map<string, Value | undefined>();
  for (const [key, entry] of Object.entries(inputs)) {
    const pointer = set.get(key) ?? 0;
    values.set(key, (pointer && (await readValue(ci, entry.kind, pointer))) || entry.default);
  }
  return values;
}
/** The inputs as filters read them, so that computing pixels needs no messages. */
export function filterInputs(values: InputValues): FilterInputs {
  const numbers = (key: string) => {
    const value = values.get(key);
    return isNumbers(value) ? value : [];
  };
  return {
    image: (key) => {
      const value = values.get(key);
      return typeof value === "object" && "render" in value ? value : undefined;
    },
    number: (key) => Number(values.get(key) ?? 0),
    vector: numbers,
    color: (key) => colorOf(numbers(key)),
    transform: (key) => transformOf(numbers(key)),
    bytes: (key) => {
      const value = values.get(key);
      return value instanceof Uint8Array ? value : undefined;
    },
    text: (key) => {
      const value = values.get(key);
      return typeof value === "string" ? value : "";
    },
  };
}

/** The object for a default or another value of an input, autoreleased, or 0 without one. */
export async function boxed(
  ci: CoreImage,
  { kind }: InputEntry,
  value: InputValue | undefined,
): Promise<number> {
  const { host } = ci;
  if (value === undefined) return 0;
  if (!isNumbers(value)) return host.core.late.foundation().property(value);
  if (kind === "color") return ci.color(colorOf(value));
  if (kind === "vector") return ci.vector(value);
  const { memory, guest } = host.core,
    buffer = memory.zero(TRANSFORM_FLOATS * WORD_BYTES),
    type = guest.heap.string(TRANSFORM_ENCODING);
  try {
    transformOf(value).forEach((part, index) =>
      memory.write(buffer + index * WORD_BYTES, floatBits(part)),
    );
    return await host.object(host.classNamed("NSValue"), "valueWithBytes:objCType:", [
      buffer,
      type,
    ]);
  } finally {
    guest.heap.free(buffer);
    guest.heap.free(type);
  }
}
