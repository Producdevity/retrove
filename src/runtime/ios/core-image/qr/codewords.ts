import capacity from "./capacity.json";
import { divisor, remainder } from "./field";

const BYTE_BITS = 8;
const MODE_BYTES = 0b0100;
const MODE_BITS = 4;
/** Versions from this one on count the bytes with 16 bits. */
const LONG_COUNT_VERSION = 10;
const LONG_COUNT_BITS = 16;
const FILLER_PAIR = 0xec11;
const FILLER = [FILLER_PAIR >>> BYTE_BITS, FILLER_PAIR & ((1 << BYTE_BITS) - 1)];
export const LAST_VERSION = 40;

export type CorrectionLevel = keyof typeof capacity.blocks;
export const isCorrectionLevel = (text: string): text is CorrectionLevel =>
  Object.hasOwn(capacity.blocks, text);

const Size = { Base: 17, Step: 4 } as const;
export const sizeOf = (version: number): number => version * Size.Step + Size.Base;
/** The modules left for data and error correction: ISO 18004, table 1. */
const Raw = {
  Quadratic: 16,
  Linear: 128,
  Constant: 64,
  AlignmentVersion: 2,
  AlignmentQuadratic: 25,
  AlignmentLinear: 10,
  AlignmentConstant: 55,
  Spacing: 7,
  InformationVersion: 7,
  InformationModules: 36,
} as const;
function rawModules(version: number): number {
  let modules = (Raw.Quadratic * version + Raw.Linear) * version + Raw.Constant;
  if (version >= Raw.AlignmentVersion) {
    const patterns = Math.floor(version / Raw.Spacing) + Raw.AlignmentVersion;
    modules -= (Raw.AlignmentQuadratic * patterns - Raw.AlignmentLinear) * patterns;
    modules += Raw.AlignmentConstant;
  }
  return version >= Raw.InformationVersion ? modules - Raw.InformationModules : modules;
}
function layoutOf(version: number, level: CorrectionLevel) {
  const total = Math.floor(rawModules(version) / BYTE_BITS),
    blocks = capacity.blocks[level][version - 1] ?? 1,
    correction = capacity.correctionBytes[level][version - 1] ?? 0;
  return { total, blocks, correction, data: total - blocks * correction };
}
const countBits = (version: number): number =>
  version < LONG_COUNT_VERSION ? BYTE_BITS : LONG_COUNT_BITS;

/** The smallest version that holds a message, or undefined when none does. */
export function versionFor(length: number, level: CorrectionLevel): number | undefined {
  for (let version = 1; version <= LAST_VERSION; version++) {
    const bits = MODE_BITS + countBits(version) + length * BYTE_BITS;
    if (bits <= layoutOf(version, level).data * BYTE_BITS) return version;
  }
  return undefined;
}
function dataBytes(message: Uint8Array, version: number, size: number): number[] {
  const bits: number[] = [];
  const append = (value: number, count: number) => {
    for (let bit = count - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  append(MODE_BYTES, MODE_BITS);
  append(message.length, countBits(version));
  for (const byte of message) append(byte, BYTE_BITS);
  append(0, Math.min(MODE_BITS, size * BYTE_BITS - bits.length));
  append(0, (BYTE_BITS - (bits.length % BYTE_BITS)) % BYTE_BITS);
  const bytes = Array.from({ length: bits.length / BYTE_BITS }, (_, index) =>
    bits
      .slice(index * BYTE_BITS, (index + 1) * BYTE_BITS)
      .reduce((value, bit) => (value << 1) | bit, 0),
  );
  for (let index = 0; bytes.length < size; index++) bytes.push(FILLER[index % FILLER.length] ?? 0);
  return bytes;
}
/** The data and error correction bytes in the order they are drawn. */
export function codewords(message: Uint8Array, version: number, level: CorrectionLevel): number[] {
  const { total, blocks, correction, data } = layoutOf(version, level),
    bytes = dataBytes(message, version, data),
    short = Math.floor(total / blocks) - correction,
    shortBlocks = blocks - (total % blocks),
    by = divisor(correction);
  let from = 0;
  const parts = Array.from({ length: blocks }, (_, index) =>
    bytes.slice(from, (from += short + Number(index >= shortBlocks))),
  );
  const result: number[] = [];
  for (let index = 0; index <= short; index++)
    for (const part of parts) {
      const byte = part[index];
      if (byte !== undefined) result.push(byte);
    }
  const checks = parts.map((part) => remainder(part, by));
  for (let index = 0; index < correction; index++)
    for (const check of checks) result.push(check[index] ?? 0);
  return result;
}
