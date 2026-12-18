import {
  BYTE_MASK,
  BYTE_VALUES,
  WORD_BITS,
  WORD_BYTES,
  readBigEndian,
  type BlockCipher,
} from "./bytes";

const BLOCK_BYTES = 8;
const HALF_BLOCK = 4;
const WORDS_PER_BLOCK = 2;
const THIRD_BOX = 2;
const ROUNDS = 16;
const P_WORDS = 18;
const BOX_COUNT = 4;
const TOTAL_WORDS = P_WORDS + BOX_COUNT * BYTE_VALUES;
const GUARD_BITS = 64;
const Shift = { First: 24, Second: 16, Third: 8 } as const;
const MACHIN = { Five: 5, Inverse: 239, Outer: 4, Inner: 4, Step: 2 } as const;

function arctanInverse(divisor: bigint, one: bigint): bigint {
  const square = divisor * divisor;
  let term = one / divisor,
    sum = term,
    denominator = BigInt(1),
    negative = true;
  while (term) {
    term /= square;
    denominator += BigInt(MACHIN.Step);
    const part = term / denominator;
    sum += negative ? -part : part;
    negative = !negative;
  }
  return sum;
}

/** The fractional hexadecimal digits of pi, which seed the initial subkeys and boxes. */
function piWords(count: number): Uint32Array {
  const bits = count * WORD_BITS + GUARD_BITS,
    one = BigInt(1) << BigInt(bits);
  const pi =
    BigInt(MACHIN.Outer) *
    (BigInt(MACHIN.Inner) * arctanInverse(BigInt(MACHIN.Five), one) -
      arctanInverse(BigInt(MACHIN.Inverse), one));
  const fraction = pi - BigInt(MACHIN.Outer - 1) * one;
  const mask = (BigInt(1) << BigInt(WORD_BITS)) - BigInt(1);
  return Uint32Array.from({ length: count }, (_, i) =>
    Number((fraction >> BigInt(bits - WORD_BITS * (i + 1))) & mask),
  );
}

let initial: Uint32Array | undefined;

export class Blowfish implements BlockCipher {
  readonly blockBytes = BLOCK_BYTES;
  readonly #subkeys: Uint32Array;
  readonly #boxes: Uint32Array;
  readonly #reversed: Uint32Array;

  constructor(key: Uint8Array) {
    initial ??= piWords(TOTAL_WORDS);
    this.#subkeys = initial.slice(0, P_WORDS);
    this.#boxes = initial.slice(P_WORDS);
    for (let i = 0; i < P_WORDS; i++) {
      const bytes = Uint8Array.from(
        { length: WORD_BYTES },
        (_, j) => key[(i * WORD_BYTES + j) % key.length] ?? 0,
      );
      this.#subkeys[i] = (this.#subkeys[i] ?? 0) ^ readBigEndian(bytes, 0);
    }
    let left = 0,
      right = 0;
    const fill = (target: Uint32Array) => {
      for (let i = 0; i < target.length; i += WORDS_PER_BLOCK) {
        [left, right] = this.#encrypt(left, right, this.#subkeys);
        target[i] = left;
        target[i + 1] = right;
      }
    };
    fill(this.#subkeys);
    fill(this.#boxes);
    this.#reversed = Uint32Array.from(this.#subkeys).reverse();
  }

  #mix(value: number): number {
    const box = (index: number, byte: number) => this.#boxes[index * BYTE_VALUES + byte] ?? 0;
    return (
      (((box(0, value >>> Shift.First) + box(1, (value >>> Shift.Second) & BYTE_MASK)) ^
        box(THIRD_BOX, (value >>> Shift.Third) & BYTE_MASK)) +
        box(BOX_COUNT - 1, value & BYTE_MASK)) >>>
      0
    );
  }

  #encrypt(inLeft: number, inRight: number, keys: Uint32Array): [number, number] {
    let left = inLeft,
      right = inRight;
    for (let i = 0; i < ROUNDS; i++) {
      left = (left ^ (keys[i] ?? 0)) >>> 0;
      right = (right ^ this.#mix(left)) >>> 0;
      [left, right] = [right, left];
    }
    [left, right] = [right, left];
    return [(left ^ (keys[ROUNDS + 1] ?? 0)) >>> 0, (right ^ (keys[ROUNDS] ?? 0)) >>> 0];
  }

  #apply(block: Uint8Array, keys: Uint32Array): void {
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const [left, right] = this.#encrypt(view.getUint32(0), view.getUint32(HALF_BLOCK), keys);
    view.setUint32(0, left);
    view.setUint32(HALF_BLOCK, right);
  }

  encryptBlock(block: Uint8Array): void {
    this.#apply(block, this.#subkeys);
  }

  decryptBlock(block: Uint8Array): void {
    this.#apply(block, this.#reversed);
  }
}
