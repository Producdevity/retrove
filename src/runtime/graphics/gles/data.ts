import { WORD_BYTES } from "../../ios/abi/scalars";
import { peek, read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { signed } from "./arguments";
import { MAX_GUEST_BYTES } from "./constants";

const encoder = new TextEncoder();
const terminator = Uint8Array.of(0);
const FIXED_ONE = 0x10000;
const WORD_RANGE = 0x100000000;
const scratch = new DataView(new ArrayBuffer(WORD_BYTES));
export type NumberKind = "int" | "float" | "boolean" | "fixed";

export interface ViewType<T> {
  readonly BYTES_PER_ELEMENT: number;
  new (buffer: ArrayBufferLike, byteOffset: number, length: number): T;
}
export type PixelArray = Uint8Array | Uint16Array | Uint32Array | Float32Array;
export interface PixelType {
  readonly BYTES_PER_ELEMENT: number;
  new (length: number): PixelArray;
  new (buffer: ArrayBufferLike, byteOffset: number, length: number): PixelArray;
}

function checkedLength(length: number): number {
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_GUEST_BYTES)
    throw new Error("Invalid GLES buffer length: " + length);
  return length;
}

/** A typed view over a copy of guest memory. */
export function sourceBuffer<T>(
  cpu: GuestMemory,
  pointer: number,
  length: number,
  Type: ViewType<T>,
): T {
  const bytes = cpu.read(pointer, checkedLength(length));
  return new Type(bytes.buffer, bytes.byteOffset, length / Type.BYTES_PER_ELEMENT);
}
export function sourceBytes(cpu: GuestMemory, pointer: number, length: number): Uint8Array {
  return sourceBuffer(cpu, pointer, length, Uint8Array);
}

/** Guest bytes for a driver call that takes its own copy before it returns; not to be kept or changed. */
export function uploadBytes(cpu: GuestMemory, pointer: number, length: number): Uint8Array {
  return peek(cpu, pointer, checkedLength(length));
}
/** `uploadBytes` as typed elements. */
export function uploadBuffer<T>(
  cpu: GuestMemory,
  pointer: number,
  length: number,
  Type: ViewType<T>,
): T {
  const bytes = uploadBytes(cpu, pointer, length);
  if (bytes.byteOffset % Type.BYTES_PER_ELEMENT) return sourceBuffer(cpu, pointer, length, Type);
  return new Type(bytes.buffer, bytes.byteOffset, length / Type.BYTES_PER_ELEMENT);
}

/** Room for four 4 x 4 matrices; longer uniform arrays are read through a view. */
const REUSED_WORDS = 64;
/** Reads the few words of a uniform or attribute into arrays that every call of that length reuses. */
export function wordReader<T>(
  cpu: GuestMemory,
  Type: ViewType<T>,
): (pointer: number, count: number) => T {
  const reused: { readonly bits: Uint32Array; readonly data: T }[] = [];
  return (pointer, count) => {
    if (count > REUSED_WORDS || checkedLength(count * WORD_BYTES) === 0)
      return uploadBuffer(cpu, pointer, count * WORD_BYTES, Type);
    let entry = reused[count];
    if (!entry) {
      const bits = new Uint32Array(count);
      reused[count] = entry = { bits, data: new Type(bits.buffer, 0, count) };
    }
    for (let index = 0; index < count; index++)
      entry.bits[index] = read32(cpu, pointer + index * WORD_BYTES);
    return entry.data;
  };
}

export function writeNumber(
  cpu: GuestMemory,
  pointer: number,
  value: number | boolean,
  kind: NumberKind,
): void {
  if (kind === "boolean") {
    cpu.write(pointer, Uint8Array.of(Number(value) !== 0 ? 1 : 0));
    return;
  }
  if (kind === "float") {
    scratch.setFloat32(0, Number(value), true);
    write32(cpu, pointer, scratch.getUint32(0, true));
    return;
  }
  write32(cpu, pointer, kind === "fixed" ? Math.round(Number(value) * FIXED_ONE) : Number(value));
}

/** Writes `values` as 64-bit integers. */
export function write64(cpu: GuestMemory, pointer: number, values: readonly number[]): void {
  values.forEach((value, index) => {
    const at = pointer + index * BigInt64Array.BYTES_PER_ELEMENT;
    write32(cpu, at, value);
    write32(cpu, at + WORD_BYTES, Math.floor(value / WORD_RANGE));
  });
}

/** Writes at most `capacity - 1` bytes of `text` and a NUL, and the length written. */
export function writeString(
  cpu: GuestMemory,
  text: string | null,
  capacity: number,
  lengthPointer: number,
  destination: number,
): void {
  const bytes = encoder.encode(text || "");
  const length = Math.max(0, Math.min(bytes.length, signed(capacity) - 1));
  if (capacity > 0 && destination) {
    if (length) cpu.write(destination, bytes.subarray(0, length));
    cpu.write(destination + length, terminator);
  }
  if (lengthPointer) write32(cpu, lengthPointer, length);
}

/** The elements of an array-like answer from getParameter, or undefined for anything else. */
export function numericList(value: unknown): number[] | undefined {
  if (
    value instanceof Float32Array ||
    value instanceof Int32Array ||
    value instanceof Uint32Array ||
    value instanceof Uint16Array ||
    value instanceof Int16Array ||
    value instanceof Uint8Array ||
    value instanceof Int8Array
  )
    return Array.from(value);
  return undefined;
}

/** A driver answer as the number a guest word holds; non-numeric answers read as zero. */
export function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "boolean" ? Number(value) : 0;
}
