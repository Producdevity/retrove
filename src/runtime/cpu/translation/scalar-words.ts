import type { ElementBits } from "./vector-instruction";
import type { Code } from "./wasm-code";
import { Op } from "./wasm-opcodes";

export const VectorWords = 4;
export const VectorBytes = 16;
export const WordBytes = 4;
export const WordBits = 32;
export const WideBits = 64;
export const ByteBits = 8;
const HalfBits = 16;
const WideBytes = 8;
const ByteMask = 0xff;
const Base = 2;
const Round = { Shift: 15, Half: 0x4000, Highest: 0x7fff } as const;
/** The i32 locals of a 128-bit value, lowest word first. */
export type Words = readonly [number, number, number, number];

/** Pushes a word made of elements that `push` leaves on the stack, lowest first; their upper bits are ignored. */
export function pack(c: Code, bits: ElementBits, push: (index: number) => void): void {
  const count = WordBits / bits;
  for (let k = 0; k < count; k++) {
    push(k);
    if (k < count - 1) c.i32(Base ** bits - 1).op(Op.I32And);
    if (k) c.i32(bits * k).op(Op.I32Shl, Op.I32Or);
  }
}
/** Pushes element `k` of the word in a local, extended to 32 bits. */
export function readElement(
  c: Code,
  word: number,
  bits: ElementBits,
  k: number,
  unsigned: boolean,
): void {
  c.get(word);
  const above = WordBits - bits * (k + 1);
  if (above) c.i32(above).op(Op.I32Shl);
  if (bits < WordBits) c.i32(WordBits - bits).op(unsigned ? Op.I32ShrU : Op.I32ShrS);
}
/** Pushes the i64 made of the words in two locals. */
export function joinWide(c: Code, low: number, high: number): Code {
  c.get(low).op(Op.I64ExtendI32U).get(high).op(Op.I64ExtendI32U);
  return c.i64(BigInt(WordBits)).op(Op.I64Shl, Op.I64Or);
}
/** Pushes both words of the i64 in a local. */
export function splitWide(c: Code, local: number): void {
  c.get(local).op(Op.I32WrapI64);
  c.get(local).i64(BigInt(WordBits)).op(Op.I64ShrU, Op.I32WrapI64);
}

export function populationCount(c: Code, words: Words): void {
  for (const word of words)
    pack(c, ByteBits, (k) =>
      c
        .get(word)
        .i32(ByteMask << (ByteBits * k))
        .op(Op.I32And, Op.I32Popcnt),
    );
}
/** Pushes the bytes `lanes` select from two operands. */
export function shuffleBytes(c: Code, lanes: readonly number[], words: readonly number[]): void {
  for (let at = 0; at < VectorBytes; at += WordBytes) {
    const [first = 0, ...rest] = lanes.slice(at, at + WordBytes);
    if (first % WordBytes === 0 && rest.every((byte, k) => byte === first + k + 1)) {
      c.get(words[first / WordBytes] ?? 0);
      continue;
    }
    pack(c, ByteBits, (k) => {
      const byte = lanes[at + k] ?? 0;
      c.get(words[Math.floor(byte / WordBytes)] ?? 0);
      c.i32(ByteBits * (byte % WordBytes)).op(Op.I32ShrU);
    });
  }
}
/** Pushes the bytes of `table` that each byte of `indices` selects; zero past the table. */
export function swizzleBytes(
  c: Code,
  table: Words,
  indices: Words,
  { low, high, index }: { readonly low: number; readonly high: number; readonly index: number },
): void {
  const [t0, t1, t2, t3] = table;
  joinWide(c, t0, t1).set(low);
  joinWide(c, t2, t3).set(high);
  for (const word of indices)
    pack(c, ByteBits, (k) => {
      readElement(c, word, ByteBits, k, true);
      c.set(index);
      c.get(low).get(high).get(index).i32(WideBytes).op(Op.I32LtU, Op.Select);
      // An i64 shift takes its amount modulo 64.
      c.get(index).i32(ByteBits).op(Op.I32Mul, Op.I64ExtendI32U, Op.I64ShrU, Op.I32WrapI64);
      c.i32(0).get(index).i32(VectorBytes).op(Op.I32LtU, Op.Select);
    });
}
/** Rounded high half of twice the product of signed 16-bit elements, saturated. */
export function multiplyHighRounded(c: Code, a: Words, b: Words, value: number): void {
  a.forEach((word, w) =>
    pack(c, HalfBits, (k) => {
      readElement(c, word, HalfBits, k, false);
      readElement(c, b[w] ?? 0, HalfBits, k, false);
      c.op(Op.I32Mul).i32(Round.Half).op(Op.I32Add).i32(Round.Shift).op(Op.I32ShrS).set(value);
      c.get(value).i32(Round.Highest).get(value).i32(Round.Highest).op(Op.I32LtS, Op.Select);
    }),
  );
}
