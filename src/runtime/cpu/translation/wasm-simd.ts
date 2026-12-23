import type { ElementBits } from "./vector-instruction";

/** Fixed-width SIMD opcodes after `SimdPrefix`, used for NEON element operations. */
export const SimdPrefix = 0xfd;

export const Simd = {
  Load: 0x00,
  Load64Zero: 0x5d,
  Const: 0x0c,
  Shuffle: 0x0d,
  Swizzle: 0x0e,
  I8Splat: 0x0f,
  I16Splat: 0x10,
  I32Splat: 0x11,
  I64Splat: 0x12,
  I32Extract: 0x1b,
  I32Replace: 0x1c,
  I64Extract: 0x1d,
  I64Replace: 0x1e,
  Not: 0x4d,
  And: 0x4e,
  AndNot: 0x4f,
  Or: 0x50,
  Xor: 0x51,
  Select: 0x52,
  I8Popcount: 0x62,
  I16MultiplyHighRound: 0x82,
} as const;

/** Opcodes by element size; sizes Wasm lacks are absent. */
export type SimdOp = Partial<Readonly<Record<ElementBits, number>>>;

/** Signed operations; `Unsigned` holds those that differ for unsigned elements. */
export const Signed = {
  add: { 8: 0x6e, 16: 0x8e, 32: 0xae, 64: 0xce },
  sub: { 8: 0x71, 16: 0x91, 32: 0xb1, 64: 0xd1 },
  mul: { 16: 0x95, 32: 0xb5, 64: 0xd5 },
  neg: { 8: 0x61, 16: 0x81, 32: 0xa1, 64: 0xc1 },
  abs: { 8: 0x60, 16: 0x80, 32: 0xa0, 64: 0xc0 },
  shl: { 8: 0x6b, 16: 0x8b, 32: 0xab, 64: 0xcb },
  shr: { 8: 0x6c, 16: 0x8c, 32: 0xac, 64: 0xcc },
  eq: { 8: 0x23, 16: 0x2d, 32: 0x37, 64: 0xd6 },
  gt: { 8: 0x27, 16: 0x31, 32: 0x3b, 64: 0xd9 },
  ge: { 8: 0x2b, 16: 0x35, 32: 0x3f, 64: 0xdb },
  lt: { 8: 0x25, 16: 0x2f, 32: 0x39, 64: 0xd8 },
  min: { 8: 0x76, 16: 0x96, 32: 0xb6 },
  max: { 8: 0x78, 16: 0x98, 32: 0xb8 },
  addSaturate: { 8: 0x6f, 16: 0x8f },
  subSaturate: { 8: 0x72, 16: 0x92 },
  /** Widening operations are indexed by the narrow element size. */
  extend: { 8: 0x87, 16: 0xa7, 32: 0xc7 },
  mulWide: { 8: 0x9c, 16: 0xbc, 32: 0xdc },
  addPairs: { 8: 0x7c, 16: 0x7e },
  /** Saturating narrows read signed elements and are indexed by the narrow element size. */
  narrow: { 8: 0x65, 16: 0x85 },
} as const satisfies Record<string, SimdOp>;

export const Unsigned = {
  ...Signed,
  shr: { 8: 0x6d, 16: 0x8d, 32: 0xad, 64: 0xcd },
  gt: { 8: 0x28, 16: 0x32, 32: 0x3c },
  ge: { 8: 0x2c, 16: 0x36, 32: 0x40 },
  lt: { 8: 0x26, 16: 0x30, 32: 0x3a },
  min: { 8: 0x77, 16: 0x97, 32: 0xb7 },
  max: { 8: 0x79, 16: 0x99, 32: 0xb9 },
  addSaturate: { 8: 0x70, 16: 0x90 },
  subSaturate: { 8: 0x73, 16: 0x93 },
  extend: { 8: 0x89, 16: 0xa9, 32: 0xc9 },
  mulWide: { 8: 0x9e, 16: 0xbe, 32: 0xde },
  addPairs: { 8: 0x7d, 16: 0x7f },
  narrow: { 8: 0x66, 16: 0x86 },
} as const satisfies Record<keyof typeof Signed, SimdOp>;

export type SimdOpName = keyof typeof Signed;
