import type { GuestMemory } from "../../../memory/guest-memory";
import {
  Argument,
  type CoreFoundationFunction,
  type CoreFoundationHost,
  type FoundationBridge,
} from "./types";

/** The CFNumberType iOS reports for each -[NSNumber objCType]; unsigned types widen. */
const CFNumberType = { Int8: 1, Int16: 2, Int32: 3, Int64: 4, Float32: 5, Float64: 6, Char: 7 };
const TYPE_FOR_ENCODING: Readonly<Record<string, number>> = {
  c: CFNumberType.Int8,
  C: CFNumberType.Int16,
  s: CFNumberType.Int16,
  S: CFNumberType.Int32,
  i: CFNumberType.Int32,
  l: CFNumberType.Int32,
  I: CFNumberType.Int64,
  L: CFNumberType.Int64,
  q: CFNumberType.Int64,
  Q: CFNumberType.Int64,
  f: CFNumberType.Float32,
  d: CFNumberType.Float64,
};
type NumberKind = "Int8" | "Int16" | "Int32" | "BigInt64" | "Float32" | "Float64";
const KIND_BYTES: Readonly<Record<NumberKind, number>> = {
  Int8: Int8Array.BYTES_PER_ELEMENT,
  Int16: Int16Array.BYTES_PER_ELEMENT,
  Int32: Int32Array.BYTES_PER_ELEMENT,
  BigInt64: BigInt64Array.BYTES_PER_ELEMENT,
  Float32: Float32Array.BYTES_PER_ELEMENT,
  Float64: Float64Array.BYTES_PER_ELEMENT,
};
/** CFNumberType values 1 to 16 and the storage each one reads and writes. */
const NUMBER_KINDS: Readonly<Record<number, NumberKind>> = {
  1: "Int8",
  2: "Int16",
  3: "Int32",
  4: "BigInt64",
  5: "Float32",
  6: "Float64",
  7: "Int8",
  8: "Int16",
  9: "Int32",
  10: "Int32",
  11: "BigInt64",
  12: "Float32",
  13: "Float64",
  14: "Int32",
  15: "Int32",
  16: "Float32",
};

function roundTrip(view: DataView, kind: NumberKind, value: number): number {
  switch (kind) {
    case "Int8":
      view.setInt8(0, value);
      return view.getInt8(0);
    case "Int16":
      view.setInt16(0, value, true);
      return view.getInt16(0, true);
    case "Int32":
      view.setInt32(0, value, true);
      return view.getInt32(0, true);
    case "BigInt64":
      view.setBigInt64(0, BigInt(Math.trunc(value)), true);
      return Number(view.getBigInt64(0, true));
    case "Float32":
      view.setFloat32(0, value, true);
      return view.getFloat32(0, true);
    case "Float64":
      view.setFloat64(0, value, true);
      return view.getFloat64(0, true);
  }
}

/** Stores `number` as the CFNumberType and reports whether it was represented exactly. */
export function storeNumber(
  cpu: GuestMemory,
  type: number,
  out: number,
  number: number,
): boolean | undefined {
  const kind = NUMBER_KINDS[type];
  if (!kind || !out) return undefined;
  if (kind === "BigInt64" && !Number.isFinite(number)) return false;
  const bytes = new Uint8Array(KIND_BYTES[kind]);
  const actual = roundTrip(new DataView(bytes.buffer), kind, number);
  cpu.write(out, bytes);
  return actual === number || (Number.isNaN(actual) && Number.isNaN(number));
}

/** Reads the number a pointer holds as the CFNumberType, or undefined for an unknown type. */
export function loadNumber(cpu: GuestMemory, type: number, pointer: number): number | undefined {
  const kind = NUMBER_KINDS[type];
  if (!kind || !pointer) return undefined;
  const bytes = cpu.read(pointer, KIND_BYTES[kind]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (kind) {
    case "Int8":
      return view.getInt8(0);
    case "Int16":
      return view.getInt16(0, true);
    case "Int32":
      return view.getInt32(0, true);
    case "BigInt64":
      return Number(view.getBigInt64(0, true));
    case "Float32":
      return view.getFloat32(0, true);
    case "Float64":
      return view.getFloat64(0, true);
  }
}

/** CFNumberGetValue: stores the number and reports whether it was represented exactly. */
export function numberValue(
  cpu: GuestMemory,
  foundation: FoundationBridge,
): (a: (index: number) => number) => number {
  return (a) =>
    Number(storeNumber(cpu, a(Argument.Second), a(Argument.Third), Number(foundation.unbox(a(0)))));
}

export function numberType(host: CoreFoundationHost): CoreFoundationFunction {
  return async (a) => {
    if (typeof host.foundation.unbox(a(0)) === "boolean") return CFNumberType.Char;
    const encoding = await host.send(a(0), "objCType");
    const code = typeof encoding === "number" ? host.cpu.read(encoding, 1)[0] : undefined;
    return (
      (code === undefined ? undefined : TYPE_FOR_ENCODING[String.fromCharCode(code)]) ??
      CFNumberType.Float64
    );
  };
}
