export const BYTE_BITS = 8;
export const WORD_BITS = 32;
export const WORD_BYTES = 4;
export const BYTE_MASK = 0xff;
export const BYTE_VALUES = 256;
const Lane = { Second: 1, Third: 2, Fourth: 3 } as const;
const Shift = { Second: 8, Third: 16, Fourth: 24 } as const;

export interface BlockCipher {
  readonly blockBytes: number;
  /** Transforms exactly one block in place. */
  encryptBlock(block: Uint8Array): void;
  decryptBlock(block: Uint8Array): void;
}

export interface StreamCipher {
  /** Returns the transformed bytes and advances the keystream. */
  process(input: Uint8Array): Uint8Array;
}

export function rotateLeft(value: number, count: number): number {
  return ((value << count) | (value >>> (WORD_BITS - count))) >>> 0;
}

export function readBigEndian(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << Shift.Fourth) |
      ((bytes[offset + Lane.Second] ?? 0) << Shift.Third) |
      ((bytes[offset + Lane.Third] ?? 0) << Shift.Second) |
      (bytes[offset + Lane.Fourth] ?? 0)) >>>
    0
  );
}

export function writeBigEndian(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> Shift.Fourth) & BYTE_MASK;
  bytes[offset + Lane.Second] = (value >>> Shift.Third) & BYTE_MASK;
  bytes[offset + Lane.Third] = (value >>> Shift.Second) & BYTE_MASK;
  bytes[offset + Lane.Fourth] = value & BYTE_MASK;
}

/** Parses a table written as whitespace-separated decimal numbers. */
export function numberTable(text: string): number[] {
  return text.trim().split(/\s+/).map(Number);
}

export function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

export function xorInto(target: Uint8Array, source: Uint8Array): void {
  for (let i = 0; i < target.length; i++) target[i] = (target[i] ?? 0) ^ (source[i] ?? 0);
}
