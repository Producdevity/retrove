import { SHORT_BYTES, WORD_BYTES, readUint16, readUint32, text } from "./bytes";

export type TagValue = string | number | readonly number[] | Uint8Array;
export type TagMap = ReadonlyMap<number, TagValue>;
export interface TiffTags {
  readonly ifd0: TagMap;
  readonly exif: TagMap;
  readonly gps: TagMap;
}
/** Pointers from the first directory to the Exif and GPS directories. */
const Pointer = { Exif: 0x8769, Gps: 0x8825 } as const;
const MAGIC = 42;
const ENTRY_BYTES = 12;
const HEADER_BYTES = 8;
const MAX_ENTRIES = 512;
const MAX_VALUES = 4096;
const MAX_UNDEFINED = 65_536;
const SIGN_BIT_SHORT = 0x8000;
const SIGN_BIT_BYTE = 0x80;
const SIGN_RANGE_SHORT = 0x10000;
const SIGN_RANGE_BYTE = 0x100;
const Type = {
  Byte: 1,
  Ascii: 2,
  Short: 3,
  Long: 4,
  Rational: 5,
  SignedByte: 6,
  Undefined: 7,
  SignedShort: 8,
  SignedLong: 9,
  SignedRational: 10,
} as const;
const TYPE_BYTES: Readonly<Record<number, number>> = {
  [Type.Byte]: 1,
  [Type.Ascii]: 1,
  [Type.Short]: SHORT_BYTES,
  [Type.Long]: WORD_BYTES,
  [Type.Rational]: WORD_BYTES * SHORT_BYTES,
  [Type.SignedByte]: 1,
  [Type.Undefined]: 1,
  [Type.SignedShort]: SHORT_BYTES,
  [Type.SignedLong]: WORD_BYTES,
  [Type.SignedRational]: WORD_BYTES * SHORT_BYTES,
};
const signed = (value: number, sign: number, range: number): number =>
  value >= sign ? value - range : value;
const SIGN_LONG = 0x8000_0000;
const RANGE_LONG = 0x1_0000_0000;

function elementAt(bytes: Uint8Array, at: number, type: number, little: boolean): number {
  switch (type) {
    case Type.Short:
      return readUint16(bytes, at, little);
    case Type.Long:
      return readUint32(bytes, at, little);
    case Type.SignedShort:
      return signed(readUint16(bytes, at, little), SIGN_BIT_SHORT, SIGN_RANGE_SHORT);
    case Type.SignedLong:
      return signed(readUint32(bytes, at, little), SIGN_LONG, RANGE_LONG);
    case Type.SignedByte:
      return signed(bytes[at] ?? 0, SIGN_BIT_BYTE, SIGN_RANGE_BYTE);
    case Type.Rational:
    case Type.SignedRational: {
      const read =
        type === Type.Rational
          ? readUint32
          : (b: Uint8Array, i: number, l: boolean) =>
              signed(readUint32(b, i, l), SIGN_LONG, RANGE_LONG);
      const denominator = readUint32(bytes, at + WORD_BYTES, little);
      return denominator ? read(bytes, at, little) / denominator : 0;
    }
    default:
      return bytes[at] ?? 0;
  }
}
function entryValue(
  bytes: Uint8Array,
  entry: number,
  base: number,
  little: boolean,
): TagValue | undefined {
  const type = readUint16(bytes, entry + SHORT_BYTES, little);
  const count = readUint32(bytes, entry + WORD_BYTES, little);
  const size = TYPE_BYTES[type];
  if (!size || !count) return undefined;
  const total = size * count;
  const valueAt =
    total <= WORD_BYTES
      ? entry + HEADER_BYTES
      : base + readUint32(bytes, entry + HEADER_BYTES, little);
  if (valueAt + total > bytes.length) return undefined;
  if (type === Type.Ascii) return text(bytes, valueAt, count).replace(/\0.*$/su, "");
  if (type === Type.Undefined)
    return count > MAX_UNDEFINED ? undefined : bytes.slice(valueAt, valueAt + count);
  if (count > MAX_VALUES) return undefined;
  const values = Array.from({ length: count }, (_, index) =>
    elementAt(bytes, valueAt + index * size, type, little),
  );
  return count === 1 ? (values[0] ?? 0) : values;
}
function readDirectory(
  bytes: Uint8Array,
  at: number,
  base: number,
  little: boolean,
): Map<number, TagValue> {
  const tags = new Map<number, TagValue>();
  const count = Math.min(readUint16(bytes, base + at, little), MAX_ENTRIES);
  for (let index = 0; index < count; index++) {
    const entry = base + at + SHORT_BYTES + index * ENTRY_BYTES;
    if (entry + ENTRY_BYTES > bytes.length) break;
    const value = entryValue(bytes, entry, base, little);
    if (value !== undefined) tags.set(readUint16(bytes, entry, little), value);
  }
  return tags;
}

/** The first directory and its Exif and GPS directories, or undefined when `bytes` is not TIFF. */
export function readTiff(bytes: Uint8Array): TiffTags | undefined {
  const order = text(bytes, 0, SHORT_BYTES);
  if (order !== "II" && order !== "MM") return undefined;
  const little = order === "II";
  if (readUint16(bytes, SHORT_BYTES, little) !== MAGIC) return undefined;
  const ifd0 = readDirectory(
    bytes,
    readUint32(bytes, SHORT_BYTES * SHORT_BYTES, little),
    0,
    little,
  );
  const child = (pointer: number): Map<number, TagValue> => {
    const at = ifd0.get(pointer);
    return typeof at === "number"
      ? readDirectory(bytes, at, 0, little)
      : new Map<number, TagValue>();
  };
  return { ifd0, exif: child(Pointer.Exif), gps: child(Pointer.Gps) };
}
