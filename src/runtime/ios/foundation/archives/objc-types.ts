import { ExceptionName, GuestRaise } from "../exceptions";

/** Type codes of the scalars `encodeValueOfObjCType:at:` stores inline in a keyed archive. */
export const TypeCode = {
  Char: "c",
  UChar: "C",
  Short: "s",
  UShort: "S",
  Int: "i",
  UInt: "I",
  Long: "l",
  ULong: "L",
  LongLong: "q",
  ULongLong: "Q",
  Float: "f",
  Double: "d",
  Bool: "B",
  Object: "@",
  CString: "*",
} as const;
export type ScalarValue = number | bigint | boolean;
interface Codec {
  readonly bytes: number;
  read(view: DataView): ScalarValue;
  write(view: DataView, value: number | bigint): void;
}
const LITTLE = true;
const SHORT = Int16Array.BYTES_PER_ELEMENT;
const WORD = Int32Array.BYTES_PER_ELEMENT;
const WIDE = BigInt64Array.BYTES_PER_ELEMENT;
const integer = (value: number | bigint) => (typeof value === "bigint" ? Number(value) : value);
const wide = (value: number | bigint) =>
  typeof value === "bigint" ? value : BigInt(Math.trunc(value));
const int32: Codec = {
  bytes: WORD,
  read: (view) => view.getInt32(0, LITTLE),
  write: (view, value) => view.setInt32(0, integer(value), LITTLE),
};
const uint32: Codec = {
  bytes: WORD,
  read: (view) => view.getUint32(0, LITTLE),
  write: (view, value) => view.setUint32(0, integer(value), LITTLE),
};
const CODECS: Readonly<Record<string, Codec>> = {
  [TypeCode.Char]: {
    bytes: 1,
    read: (view) => view.getInt8(0),
    write: (view, value) => view.setInt8(0, integer(value)),
  },
  [TypeCode.UChar]: {
    bytes: 1,
    read: (view) => view.getUint8(0),
    write: (view, value) => view.setUint8(0, integer(value)),
  },
  [TypeCode.Short]: {
    bytes: SHORT,
    read: (view) => view.getInt16(0, LITTLE),
    write: (view, value) => view.setInt16(0, integer(value), LITTLE),
  },
  [TypeCode.UShort]: {
    bytes: SHORT,
    read: (view) => view.getUint16(0, LITTLE),
    write: (view, value) => view.setUint16(0, integer(value), LITTLE),
  },
  [TypeCode.Int]: int32,
  [TypeCode.Long]: int32,
  [TypeCode.UInt]: uint32,
  [TypeCode.ULong]: uint32,
  [TypeCode.LongLong]: {
    bytes: WIDE,
    read: (view) => view.getBigInt64(0, LITTLE),
    write: (view, value) => view.setBigInt64(0, wide(value), LITTLE),
  },
  [TypeCode.ULongLong]: {
    bytes: WIDE,
    read: (view) => view.getBigUint64(0, LITTLE),
    write: (view, value) => view.setBigUint64(0, wide(value), LITTLE),
  },
  [TypeCode.Float]: {
    bytes: WORD,
    read: (view) => view.getFloat32(0, LITTLE),
    write: (view, value) => view.setFloat32(0, integer(value), LITTLE),
  },
  [TypeCode.Double]: {
    bytes: WIDE,
    read: (view) => view.getFloat64(0, LITTLE),
    write: (view, value) => view.setFloat64(0, integer(value), LITTLE),
  },
  [TypeCode.Bool]: {
    bytes: 1,
    read: (view) => view.getUint8(0) !== 0,
    write: (view, value) => view.setUint8(0, Number(Boolean(value))),
  },
};

function codec(code: string): Codec {
  const found = CODECS[code];
  if (!found) throw unsupported(code);
  return found;
}
export function unsupported(type: string): GuestRaise {
  return new GuestRaise(
    ExceptionName.InvalidArgument,
    `Unsupported Objective-C type encoding '${type}' in a keyed archive`,
  );
}
/** The one type code of an `encodeValueOfObjCType:at:` type string; aggregates are rejected. */
export function typeCode(type: string): string {
  const [code] = type;
  if (!code || type.length !== 1) throw unsupported(type);
  return code;
}
export function isScalarCode(code: string): boolean {
  return code in CODECS;
}
export function scalarSize(code: string): number {
  return codec(code).bytes;
}
export function readScalar(code: string, bytes: Uint8Array): ScalarValue {
  return codec(code).read(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}
export function scalarBytes(code: string, value: number | bigint | boolean): Uint8Array {
  const target = codec(code);
  const result = new Uint8Array(target.bytes);
  target.write(new DataView(result.buffer), typeof value === "boolean" ? Number(value) : value);
  return result;
}
