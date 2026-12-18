export const BYTE_BITS = 8;
export const BYTE_MASK = 0xff;
export const SHORT_MASK = 0xffff;
export const SHORT_BYTES = 2;
export const WORD_BYTES = 4;
export const RGB_CHANNELS = 3;
export const RGBA_CHANNELS = 4;
export const ALPHA_OFFSET = 3;
export const OPAQUE = 255;
export const HEX_RADIX = 16;

/** A table written as whitespace-separated numbers. */
export const numbers = (text: string): number[] => text.trim().split(/\s+/u).map(Number);

export const text = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

export function readUint16(bytes: Uint8Array, at: number, little = false): number {
  const first = bytes[at] ?? 0,
    second = bytes[at + 1] ?? 0;
  return little ? first | (second << BYTE_BITS) : (first << BYTE_BITS) | second;
}
export function readUint32(bytes: Uint8Array, at: number, little = false): number {
  const high = little ? readUint16(bytes, at + SHORT_BYTES, true) : readUint16(bytes, at);
  const low = little ? readUint16(bytes, at, true) : readUint16(bytes, at + SHORT_BYTES);
  return high * (SHORT_MASK + 1) + low;
}
export const startsWith = (bytes: Uint8Array, prefix: readonly number[]): boolean =>
  prefix.every((value, index) => bytes[index] === value);

/** A growing byte buffer. */
export class ByteWriter {
  private chunks: Uint8Array[] = [];
  length = 0;
  bytes(bytes: ArrayLike<number>): void {
    this.chunks.push(Uint8Array.from(bytes));
    this.length += bytes.length;
  }
  byte(value: number): void {
    this.bytes([value & BYTE_MASK]);
  }
  uint16(value: number): void {
    this.bytes([(value >>> BYTE_BITS) & BYTE_MASK, value & BYTE_MASK]);
  }
  uint32(value: number): void {
    this.uint16(value >>> (BYTE_BITS * SHORT_BYTES));
    this.uint16(value & SHORT_MASK);
  }
  ascii(value: string): void {
    this.bytes(Array.from(value, (char) => char.charCodeAt(0) & BYTE_MASK));
  }
  result(): Uint8Array {
    const output = new Uint8Array(this.length);
    let at = 0;
    for (const chunk of this.chunks) {
      output.set(chunk, at);
      at += chunk.length;
    }
    return output;
  }
}
