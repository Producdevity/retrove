import { isRegular, isSpace } from "../file/characters";
import {
  numberValue,
  pdfName,
  type PdfEntries,
  type PdfObject,
  type PdfStream,
} from "../file/objects";
import { PdfParser } from "../file/parser";

export interface Operation {
  readonly operator: string;
  readonly operands: readonly PdfObject[];
}
const MAX_OPERANDS = 1024;
const BYTE_BITS = 8;
const END = "EI";
/** The short keys and values that inline images may use. */
const LONG_KEYS: ReadonlyMap<string, string> = new Map([
  ["BPC", "BitsPerComponent"],
  ["CS", "ColorSpace"],
  ["D", "Decode"],
  ["DP", "DecodeParms"],
  ["F", "Filter"],
  ["H", "Height"],
  ["IM", "ImageMask"],
  ["I", "Interpolate"],
  ["W", "Width"],
]);
const LONG_SPACES: ReadonlyMap<string, string> = new Map([
  ["G", "DeviceGray"],
  ["RGB", "DeviceRGB"],
  ["CMYK", "DeviceCMYK"],
  ["I", "Indexed"],
]);
const COMPONENTS: ReadonlyMap<string, number> = new Map([
  ["DeviceGray", "g".length],
  ["DeviceRGB", "rgb".length],
  ["DeviceCMYK", "cmyk".length],
  ["Indexed", 1],
]);

const longSpace = (value: PdfObject): PdfObject => {
  if (value.kind === "name") return pdfName(LONG_SPACES.get(value.value) ?? value.value);
  return value.kind === "array" ? { kind: "array", items: value.items.map(longSpace) } : value;
};

/** The size of the samples when nothing compresses them. */
function plainSize(entries: PdfEntries): number | undefined {
  if (entries.has("Filter")) return undefined;
  const width = numberValue(entries.get("Width")),
    height = numberValue(entries.get("Height"));
  if (width === undefined || height === undefined) return undefined;
  const mask = entries.get("ImageMask"),
    space = entries.get("ColorSpace"),
    first = space?.kind === "array" ? space.items[0] : space;
  const stencil = mask?.kind === "boolean" && mask.value;
  const bits = stencil ? 1 : (numberValue(entries.get("BitsPerComponent")) ?? BYTE_BITS),
    components = stencil ? 1 : COMPONENTS.get(first?.kind === "name" ? first.value : "");
  return components && Math.ceil((width * bits * components) / BYTE_BITS) * height;
}
/** Whether `EI` stands on its own at `at`. */
function endsAt(bytes: Uint8Array, at: number): boolean {
  return (
    bytes[at] === END.charCodeAt(0) &&
    bytes[at + 1] === END.charCodeAt(1) &&
    !isRegular(bytes[at + END.length])
  );
}

/** The image after `BI`, leaving the parser behind its `EI`. */
function inlineImage(parser: PdfParser): PdfStream | undefined {
  const entries: PdfEntries = new Map();
  for (let key = parser.next(); ; key = parser.next()) {
    if (!key) return undefined;
    if (key.kind === "operator" && key.value === "ID") break;
    if (key.kind !== "name") continue;
    const name = LONG_KEYS.get(key.value) ?? key.value,
      value = parser.object();
    entries.set(name, name === "ColorSpace" ? longSpace(value) : value);
  }
  const { bytes } = parser,
    start = parser.at + 1,
    size = plainSize(entries);
  let end = Math.min(bytes.length, start + (size ?? 0));
  while (end < bytes.length && !(endsAt(bytes, end) && isSpace(bytes[end - 1]))) end++;
  parser.at = Math.min(bytes.length, end + END.length);
  return {
    kind: "stream",
    dictionary: { kind: "dictionary", entries },
    raw: bytes.subarray(start, size === undefined ? end : start + size),
  };
}

/** The operators of a content stream with what stands before each; an inline image arrives as `EI`. */
export function* operations(bytes: Uint8Array): Generator<Operation> {
  const parser = new PdfParser(bytes, 0, false);
  let operands: PdfObject[] = [];
  for (let token = parser.next(); token; token = parser.next()) {
    if (token.kind !== "operator") {
      if (operands.length < MAX_OPERANDS) operands.push(token);
      continue;
    }
    if (token.value === "BI") {
      const image = inlineImage(parser);
      if (image) yield { operator: END, operands: [image] };
    } else yield { operator: token.value, operands };
    operands = [];
  }
}
