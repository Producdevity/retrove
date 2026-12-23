import { byteText, findText, isDigit, isSpace, Char } from "./characters";
import { streamData } from "./filters";
import {
  Fields,
  NULL,
  type PdfDictionary,
  type PdfObject,
  type PdfStream,
  type Resolver,
} from "./objects";
import { PdfParser } from "./parser";

export type Entry =
  | { readonly kind: "offset"; readonly offset: number; readonly generation: number }
  | { readonly kind: "packed"; readonly stream: number; readonly index: number }
  | { readonly kind: "free" };
/** Where the objects of a file are, and its trailer. */
export interface CrossReferences {
  readonly entries: Map<number, Entry>;
  readonly trailer: PdfDictionary;
}
export interface IndirectObject {
  readonly number: number;
  readonly generation: number;
  readonly object: PdfObject;
}
const START = "startxref";
const STREAM_END = "endstream";
const STREAM = "stream";
const MAX_SECTIONS = 1024;
/** The largest object number taken seriously. */
const MAX_OBJECTS = 0x80_0000;
const FIELD_COUNT = 3;
const BYTE_VALUES = 256;
const RANGE_PAIR = 2;
const HEADER_NUMBERS = 2;
const HEADER_BYTES = 16;
const HEADER_MINOR = 2;
const EntryType = { Free: 0, Offset: 1, Packed: 2 } as const;
/** Lengths are looked up through this until the cross references are read. */
const DIRECT: Resolver = {
  resolve: (object) => (object && object.kind !== "reference" ? object : NULL),
};

function streamBytes(parser: PdfParser, length: number | undefined): Uint8Array {
  const { bytes } = parser;
  let start = parser.at;
  if (bytes[start] === Char.Return) start++;
  if (bytes[start] === Char.Newline) start++;
  if (length !== undefined && length >= 0 && start + length <= bytes.length) {
    const after = new PdfParser(bytes, start + length, false).next();
    if (after?.kind === "operator" && after.value.startsWith(STREAM_END)) {
      parser.at = start + length;
      return bytes.subarray(start, start + length);
    }
  }
  const found = findText(bytes, STREAM_END, start);
  let end = found < 0 ? bytes.length : found;
  parser.at = end;
  if (end > start && bytes[end - 1] === Char.Newline) end--;
  if (end > start && bytes[end - 1] === Char.Return) end--;
  return bytes.subarray(start, end);
}

/** The object that starts at `at` as `7 0 obj`, or undefined when something else does. */
export function indirectObject(
  bytes: Uint8Array,
  at: number,
  resolver: Resolver = DIRECT,
): IndirectObject | undefined {
  const parser = new PdfParser(bytes, at, false);
  const number = parser.next(),
    generation = parser.next(),
    keyword = parser.next();
  if (number?.kind !== "integer" || generation?.kind !== "integer") return undefined;
  if (keyword?.kind !== "operator" || !keyword.value.startsWith("obj")) return undefined;
  const body = new PdfParser(bytes, parser.at - (keyword.value.length - "obj".length));
  const object = body.object();
  const header = { number: number.value, generation: generation.value };
  if (object.kind !== "dictionary") return { ...header, object };
  const after = body.next();
  if (after?.kind !== "operator" || after.value !== STREAM) return { ...header, object };
  const length = new Fields(resolver, object).number("Length");
  return {
    ...header,
    object: { kind: "stream", dictionary: object, raw: streamBytes(body, length) },
  };
}

function tableSection(parser: PdfParser, entries: Map<number, Entry>): PdfDictionary | undefined {
  for (;;) {
    const first = parser.next();
    if (first?.kind === "operator" && first.value === "trailer") {
      const trailer = new PdfParser(parser.bytes, parser.at).object();
      return trailer.kind === "dictionary" ? trailer : undefined;
    }
    const count = parser.next();
    if (first?.kind !== "integer" || count?.kind !== "integer") return undefined;
    for (let index = 0; index < count.value; index++) {
      const offset = parser.next(),
        generation = parser.next(),
        use = parser.next();
      if (offset?.kind !== "integer" || generation?.kind !== "integer") return undefined;
      if (use?.kind !== "operator") return undefined;
      const number = first.value + index;
      if (entries.has(number) || number > MAX_OBJECTS) continue;
      entries.set(
        number,
        use.value === "n"
          ? { kind: "offset", offset: offset.value, generation: generation.value }
          : { kind: "free" },
      );
    }
  }
}

function streamSection(stream: PdfStream, entries: Map<number, Entry>): PdfDictionary | undefined {
  const fields = new Fields(DIRECT, stream.dictionary);
  const widths = fields.numbers("W"),
    data = streamData(DIRECT, stream)?.bytes;
  if (!widths || widths.length < FIELD_COUNT || !data) return undefined;
  const [typeWidth = 0, secondWidth = 0, thirdWidth = 0] = widths;
  const rowBytes = widths.reduce((sum, width) => sum + Math.max(0, width), 0);
  if (!rowBytes) return undefined;
  const field = (at: number, width: number, missing: number) => {
    if (!width) return missing;
    let value = 0;
    for (let index = 0; index < width; index++)
      value = value * BYTE_VALUES + (data[at + index] ?? 0);
    return value;
  };
  const ranges = fields.numbers("Index") ?? [0, fields.number("Size") ?? 0];
  let at = 0;
  for (let range = 0; range + 1 < ranges.length; range += RANGE_PAIR)
    for (let index = 0; index < (ranges[range + 1] ?? 0) && at + rowBytes <= data.length; index++) {
      const type = field(at, typeWidth, EntryType.Offset),
        second = field(at + typeWidth, secondWidth, 0),
        third = field(at + typeWidth + secondWidth, thirdWidth, 0),
        number = (ranges[range] ?? 0) + index;
      at += rowBytes;
      if (entries.has(number) || number > MAX_OBJECTS) continue;
      if (type === EntryType.Offset)
        entries.set(number, { kind: "offset", offset: second, generation: third });
      else if (type === EntryType.Packed)
        entries.set(number, { kind: "packed", stream: second, index: third });
      else if (type === EntryType.Free) entries.set(number, { kind: "free" });
    }
  return stream.dictionary;
}

function section(
  bytes: Uint8Array,
  at: number,
  entries: Map<number, Entry>,
): PdfDictionary | undefined {
  const parser = new PdfParser(bytes, at, false);
  const word = parser.next();
  if (word?.kind === "operator" && word.value === "xref") return tableSection(parser, entries);
  const object = indirectObject(bytes, at)?.object;
  return object?.kind === "stream" ? streamSection(object, entries) : undefined;
}

/** Follows the chain of cross-reference sections from the end of the file. */
export function readCrossReferences(bytes: Uint8Array, start: number): CrossReferences | undefined {
  const entries = new Map<number, Entry>(),
    trailer: PdfDictionary = { kind: "dictionary", entries: new Map() },
    seen = new Set<number>(),
    waiting = [start];
  for (let at = waiting.shift(); at !== undefined; at = waiting.shift()) {
    if (seen.has(at) || at < 0 || at >= bytes.length || seen.size > MAX_SECTIONS) continue;
    seen.add(at);
    const found = section(bytes, at, entries);
    if (!found) return undefined;
    for (const [key, value] of found.entries)
      if (!trailer.entries.has(key)) trailer.entries.set(key, value);
    const fields = new Fields(DIRECT, found);
    for (const next of [fields.number("XRefStm"), fields.number("Prev")])
      if (next !== undefined) waiting.push(next);
  }
  return trailer.entries.has("Root") ? { entries, trailer } : undefined;
}

/** Where the last startxref points, or undefined when it is missing. */
export function crossReferenceStart(bytes: Uint8Array, at: number): number | undefined {
  if (at < 0) return undefined;
  const offset = new PdfParser(bytes, at + START.length, false).next();
  return offset?.kind === "integer" ? offset.value : undefined;
}

/** The start of `7 0` before an `obj` at `at`, or undefined. */
function headerStart(bytes: Uint8Array, at: number): number | undefined {
  let cursor = at - 1;
  for (let count = 0; count < HEADER_NUMBERS; count++) {
    const spaces = cursor;
    while (isSpace(bytes[cursor])) cursor--;
    if (count && spaces === cursor) return undefined;
    const digits = cursor;
    while (isDigit(bytes[cursor])) cursor--;
    if (digits === cursor) return undefined;
  }
  return cursor + 1;
}

/** Finds the objects of a file whose cross references are damaged by looking for them. */
export function rebuildCrossReferences(bytes: Uint8Array): CrossReferences {
  const entries = new Map<number, Entry>(),
    trailer: PdfDictionary = { kind: "dictionary", entries: new Map() };
  const adopt = (dictionary: PdfDictionary) => {
    for (const key of ["Root", "Info", "ID", "Encrypt"]) {
      const value = dictionary.entries.get(key);
      if (value) trailer.entries.set(key, value);
    }
  };
  for (let at = findText(bytes, "obj"); at >= 0; at = findText(bytes, "obj", at + 1)) {
    const start = headerStart(bytes, at);
    if (start === undefined) continue;
    const found = indirectObject(bytes, start);
    if (!found || found.number > MAX_OBJECTS) continue;
    entries.set(found.number, { kind: "offset", offset: start, generation: found.generation });
    const { object, number } = found;
    if (object.kind !== "stream" && object.kind !== "dictionary") continue;
    const dictionary = object.kind === "stream" ? object.dictionary : object;
    const type = new Fields(DIRECT, dictionary).name("Type");
    if (type === "Catalog" && !trailer.entries.has("Root"))
      trailer.entries.set("Root", {
        kind: "reference",
        number,
        generation: found.generation,
      });
    if (type === "XRef") adopt(dictionary);
    if (type === "ObjStm" && object.kind === "stream") packedNumbers(object, number, entries);
  }
  for (let at = findText(bytes, "trailer"); at >= 0; at = findText(bytes, "trailer", at + 1)) {
    const object = new PdfParser(bytes, at + "trailer".length).object();
    if (object.kind === "dictionary") adopt(object);
  }
  return { entries, trailer };
}
/** The objects inside an object stream, which only fill numbers nothing else has. */
function packedNumbers(stream: PdfStream, number: number, entries: Map<number, Entry>): void {
  const count = new Fields(DIRECT, stream.dictionary).number("N") ?? 0,
    data = streamData(DIRECT, stream)?.bytes;
  if (!data) return;
  const parser = new PdfParser(data, 0, false);
  for (let index = 0; index < count; index++) {
    const packed = parser.next(),
      offset = parser.next();
    if (packed?.kind !== "integer" || offset?.kind !== "integer") return;
    if (!entries.has(packed.value))
      entries.set(packed.value, { kind: "packed", stream: number, index });
  }
}
export const headerVersion = (bytes: Uint8Array): readonly [number, number] => {
  const text = /^%PDF-(\d+)\.(\d+)/u.exec(byteText(bytes.subarray(0, HEADER_BYTES)));
  return [Number(text?.[1] ?? 1), Number(text?.[HEADER_MINOR] ?? 0)];
};
