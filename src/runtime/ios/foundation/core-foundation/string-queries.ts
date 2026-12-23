import { after } from "../../libc/files/eventually";
import { doubleBits } from "../../abi/scalars";
import { decodeText } from "../text/encoding";
import { CFEncoding, nsEncodingFor } from "../string-encodings";
import { LEGACY_ENCODINGS } from "../text/legacy-encodings";
import { encoded } from "./encoding";
import { compareStrings } from "./mutable-strings";
import { findText } from "./string-search";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const UTF16_UNIT = 2;
const WORD = Uint32Array.BYTES_PER_ELEMENT;
const BYTE_MASK = 0xff;
const BYTE_BITS = 8;
const BYTE_ORDER_SECOND = 0xfe;
const CF_NOT_FOUND = 0xffff_ffff;
/** Argument positions of CFStringGetBytes after the string and its range. */
const Bytes = { Encoding: 3, Loss: 4, External: 5, Buffer: 6, Capacity: 7, Used: 8 } as const;
/** Where the result pointer sits for CFStringFindWithOptions and its locale variant. */
const Found = { Plain: 5, Localized: 6 } as const;
const ASCII_ONLY = /^[\p{ASCII}]*$/u;
const LEADING_DOUBLE = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/u;
const RANGE_ERROR = "CFRange outside string";
const BYTE_ORDER_MARK = Uint8Array.of(BYTE_MASK, BYTE_ORDER_SECOND);
export const SUPPORTED_ENCODINGS: readonly number[] = [
  CFEncoding.ASCII,
  CFEncoding.UTF8,
  CFEncoding.ISOLatin1,
  CFEncoding.Unicode,
  CFEncoding.UTF16BE,
  CFEncoding.UTF16LE,
  CFEncoding.UTF32,
  CFEncoding.UTF32BE,
  CFEncoding.UTF32LE,
  ...LEGACY_ENCODINGS.map(({ cf }) => cf),
];
type Arguments = (index: number) => number;

/** The `start` and `end` of a CFRange argument pair, checked against the string length. */
export function textRange(a: Arguments, first: number, length: number) {
  const start = a(first),
    count = a(first + 1);
  if (start + count > length) throw new Error(RANGE_ERROR);
  return { start, end: start + count };
}

/** Converts `value` to `encoding` as CFStringGetBytes does, stopping where the buffer ends. */
export function convertedBytes(
  value: string,
  encoding: number,
  loss: number,
  external: boolean,
  capacity: number | undefined,
): { bytes: Uint8Array; units: number } {
  const bytes: number[] = [];
  if (external && encoding === CFEncoding.Unicode) bytes.push(...BYTE_ORDER_MARK);
  let units = 0;
  for (const character of value) {
    const piece = encoded(character, encoding) ?? (loss ? Uint8Array.of(loss) : null);
    if (!piece) break;
    if (capacity !== undefined && bytes.length + piece.length > capacity) break;
    bytes.push(...piece);
    units += character.length;
  }
  return { bytes: Uint8Array.from(bytes), units };
}

export function stringSearches(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const { text } = host;
  const search = (a: Arguments, options: number, result: number): number => {
    const value = text(a(0)),
      { start, end } = textRange(a, Argument.Third, value.length);
    const hit = findText(value, text(a(1)), start, end, options);
    if (result) {
      host.write(result, hit ? hit[0] : CF_NOT_FOUND);
      host.write(result + WORD, hit ? hit[1] : 0);
    }
    return Number(Boolean(hit));
  };
  const compare = (a: Arguments): number => {
    const { start, end } = textRange(a, Argument.Third, text(a(0)).length);
    return compareStrings(text(a(0)).slice(start, end), text(a(1)), a(Argument.Fifth));
  };
  return {
    _CFStringFind: (a) => {
      const value = text(a(1)),
        hit = findText(value, text(a(Argument.Third)), 0, value.length, a(Argument.Fourth));
      host.write(a(0), hit ? hit[0] : CF_NOT_FOUND);
      host.write(a(0) + Uint32Array.BYTES_PER_ELEMENT, hit ? hit[1] : 0);
    },
    _CFStringFindWithOptions: (a) => search(a, a(Argument.Fifth), a(Found.Plain)),
    _CFStringFindWithOptionsAndLocale: (a) => search(a, a(Argument.Fifth), a(Found.Localized)),
    _CFStringCompareWithOptions: compare,
    _CFStringCompareWithOptionsAndLocale: compare,
  };
}

export function stringQueries(
  host: CoreFoundationHost,
  items: (pointer: number) => readonly number[],
): Record<string, CoreFoundationFunction> {
  const { cpu, text, makeString } = host;
  const format = (a: Arguments) =>
    host.foundation.formatted(a(Argument.Third), (index) =>
      host.read(a(Argument.Fourth) + index * WORD),
    );
  return {
    _CFStringCreateWithFormatAndArguments: (a) => after(format(a), (value) => makeString(value)),
    _CFStringCreateWithBytes: (a) => {
      const value = decodeText(
        cpu.read(a(1), a(Argument.Third)),
        nsEncodingFor(a(Argument.Fourth)),
      );
      return value === null ? 0 : makeString(value);
    },
    _CFStringCreateByCombiningStrings: (a) =>
      makeString(
        items(a(1))
          .map((item) => text(item))
          .join(a(Argument.Third) ? text(a(Argument.Third)) : ""),
      ),
    _CFStringGetCharacterAtIndex: (a) => {
      const value = text(a(0));
      if (a(1) >= value.length) throw new Error(RANGE_ERROR);
      return value.charCodeAt(a(1));
    },
    _CFStringGetCharacters: (a) => {
      const { start, end } = textRange(a, 1, text(a(0)).length);
      const value = text(a(0)).slice(start, end);
      for (let i = 0; i < value.length; i++)
        cpu.write(
          a(Argument.Fourth) + i * UTF16_UNIT,
          Uint8Array.of(value.charCodeAt(i) & BYTE_MASK, value.charCodeAt(i) >> BYTE_BITS),
        );
    },
    _CFStringGetBytes: (a) => {
      const { start, end } = textRange(a, 1, text(a(0)).length);
      const [buffer, used] = [a(Bytes.Buffer), a(Bytes.Used)];
      const result = convertedBytes(
        text(a(0)).slice(start, end),
        a(Bytes.Encoding),
        a(Bytes.Loss) & BYTE_MASK,
        Boolean(a(Bytes.External)),
        buffer ? a(Bytes.Capacity) : undefined,
      );
      if (buffer) cpu.write(buffer, result.bytes);
      if (used) host.write(used, result.bytes.length);
      return result.units;
    },
    _CFStringGetDoubleValue: (a) =>
      doubleBits(Number.parseFloat(LEADING_DOUBLE.exec(text(a(0)))?.[0] ?? "0")),
    _CFStringGetFastestEncoding: (a) =>
      ASCII_ONLY.test(text(a(0))) ? CFEncoding.MacRoman : CFEncoding.Unicode,
    _CFStringIsEncodingAvailable: (a) => Number(SUPPORTED_ENCODINGS.includes(a(0))),
  };
}
