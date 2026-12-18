import { BYTE_BITS, WORD_BITS, numberTable, type BlockCipher } from "./bytes";

const BLOCK_BYTES = 8;
const FIRST_KEY_END = BLOCK_BYTES;
const SECOND_KEY_END = BLOCK_BYTES + BLOCK_BYTES;
const THIRD_KEY_END = SECOND_KEY_END + BLOCK_BYTES;
const BLOCK_BITS = 64;
const HALF_BITS = 32;
const KEY_HALF_BITS = 28;
const SUBKEY_COUNT = 16;
const BOXES = 8;
const GROUP_BITS = 6;
const GROUP_MASK = 0x3f;
const BOX_ENTRIES = 64;
const ROW_STRIDE = 16;
const GROUP_STEP = 4;
const SIX_BIT_SHIFT = 26;
const NIBBLE_BASE = 28;

const INITIAL = `58 50 42 34 26 18 10 2 60 52 44 36 28 20 12 4 62 54 46 38 30 22 14 6 64 56 48 40 32 24 16 8
57 49 41 33 25 17 9 1 59 51 43 35 27 19 11 3 61 53 45 37 29 21 13 5 63 55 47 39 31 23 15 7`;
const PERMUTATION = `16 7 20 21 29 12 28 17 1 15 23 26 5 18 31 10 2 8 24 14 32 27 3 9 19 13 30 6 22 11 4 25`;
const KEY_CHOICE_ONE = `57 49 41 33 25 17 9 1 58 50 42 34 26 18 10 2 59 51 43 35 27 19 11 3 60 52 44 36
63 55 47 39 31 23 15 7 62 54 46 38 30 22 14 6 61 53 45 37 29 21 13 5 28 20 12 4`;
const KEY_CHOICE_TWO = `14 17 11 24 1 5 3 28 15 6 21 10 23 19 12 4 26 8 16 7 27 20 13 2
41 52 31 37 47 55 30 40 51 45 33 48 44 49 39 56 34 53 46 42 50 36 29 32`;
const ROTATIONS = `1 1 2 2 2 2 2 2 1 2 2 2 2 2 2 1`;
const SUBSTITUTION = [
  `14 4 13 1 2 15 11 8 3 10 6 12 5 9 0 7 0 15 7 4 14 2 13 1 10 6 12 11 9 5 3 8
   4 1 14 8 13 6 2 11 15 12 9 7 3 10 5 0 15 12 8 2 4 9 1 7 5 11 3 14 10 0 6 13`,
  `15 1 8 14 6 11 3 4 9 7 2 13 12 0 5 10 3 13 4 7 15 2 8 14 12 0 1 10 6 9 11 5
   0 14 7 11 10 4 13 1 5 8 12 6 9 3 2 15 13 8 10 1 3 15 4 2 11 6 7 12 0 5 14 9`,
  `10 0 9 14 6 3 15 5 1 13 12 7 11 4 2 8 13 7 0 9 3 4 6 10 2 8 5 14 12 11 15 1
   13 6 4 9 8 15 3 0 11 1 2 12 5 10 14 7 1 10 13 0 6 9 8 7 4 15 14 3 11 5 2 12`,
  `7 13 14 3 0 6 9 10 1 2 8 5 11 12 4 15 13 8 11 5 6 15 0 3 4 7 2 12 1 10 14 9
   10 6 9 0 12 11 7 13 15 1 3 14 5 2 8 4 3 15 0 6 10 1 13 8 9 4 5 11 12 7 2 14`,
  `2 12 4 1 7 10 11 6 8 5 3 15 13 0 14 9 14 11 2 12 4 7 13 1 5 0 15 10 3 9 8 6
   4 2 1 11 10 13 7 8 15 9 12 5 6 3 0 14 11 8 12 7 1 14 2 13 6 15 0 9 10 4 5 3`,
  `12 1 10 15 9 2 6 8 0 13 3 4 14 7 5 11 10 15 4 2 7 12 9 5 6 1 13 14 0 11 3 8
   9 14 15 5 2 8 12 3 7 0 4 10 1 13 11 6 4 3 2 12 9 5 15 10 11 14 1 7 6 0 8 13`,
  `4 11 2 14 15 0 8 13 3 12 9 7 5 10 6 1 13 0 11 7 4 9 1 10 14 3 5 12 2 15 8 6
   1 4 11 13 12 3 7 14 10 15 6 8 0 5 9 2 6 11 13 8 1 4 10 7 9 5 0 15 14 2 3 12`,
  `13 2 8 4 6 15 11 1 10 9 3 14 5 0 12 7 1 15 13 8 10 3 7 4 12 5 6 11 0 14 9 2
   7 11 4 1 9 12 14 2 0 6 10 13 15 3 5 8 2 1 14 7 4 10 8 13 15 12 9 0 3 5 6 11`,
] as const;

function permute(bits: readonly number[], table: readonly number[]): number[] {
  return table.map((position) => bits[position - 1] ?? 0);
}

function toBits(bytes: Uint8Array): number[] {
  return Array.from(bytes, (byte) =>
    Array.from({ length: BYTE_BITS }, (_, i) => (byte >>> (BYTE_BITS - 1 - i)) & 1),
  ).flat();
}

function toWord(bits: readonly number[], start: number): number {
  let word = 0;
  for (let i = 0; i < HALF_BITS; i++) word = ((word << 1) | (bits[start + i] ?? 0)) >>> 0;
  return word;
}

interface Tables {
  readonly initial: number[];
  readonly final: number[];
  readonly choiceOne: number[];
  readonly choiceTwo: number[];
  readonly rotations: number[];
  readonly combined: Uint32Array[];
}

function buildTables(): Tables {
  const initial = numberTable(INITIAL),
    permutation = numberTable(PERMUTATION);
  const final = new Array<number>(BLOCK_BITS).fill(0);
  initial.forEach((source, index) => {
    final[source - 1] = index + 1;
  });
  const boxes = SUBSTITUTION.map((box) => {
    const entries = numberTable(box);
    return Uint32Array.from({ length: BOX_ENTRIES }, (_, index) => {
      const row = ((index >>> (GROUP_BITS - 1)) << 1) | (index & 1),
        column = (index >>> 1) & (ROW_STRIDE - 1);
      return entries[row * ROW_STRIDE + column] ?? 0;
    });
  });
  const combined = boxes.map((box, index) =>
    Uint32Array.from(box, (nibble) => {
      const word = (nibble << (NIBBLE_BASE - GROUP_STEP * index)) >>> 0,
        bits = Array.from({ length: HALF_BITS }, (_, i) => (word >>> (HALF_BITS - 1 - i)) & 1);
      return toWord(permute(bits, permutation), 0);
    }),
  );
  return {
    initial,
    final,
    choiceOne: numberTable(KEY_CHOICE_ONE),
    choiceTwo: numberTable(KEY_CHOICE_TWO),
    rotations: numberTable(ROTATIONS),
    combined,
  };
}

let shared: Tables | undefined;
function tables(): Tables {
  shared ??= buildTables();
  return shared;
}

function rotate(bits: number[], count: number): number[] {
  return [...bits.slice(count), ...bits.slice(0, count)];
}

/** Returns sixteen subkeys, each as eight six-bit groups. */
function schedule(key: Uint8Array): number[][] {
  const { choiceOne, choiceTwo, rotations } = tables();
  const chosen = permute(toBits(key.subarray(0, BLOCK_BYTES)), choiceOne);
  let left = chosen.slice(0, KEY_HALF_BITS),
    right = chosen.slice(KEY_HALF_BITS);
  return Array.from({ length: SUBKEY_COUNT }, (_, round) => {
    left = rotate(left, rotations[round] ?? 0);
    right = rotate(right, rotations[round] ?? 0);
    const bits = permute([...left, ...right], choiceTwo);
    return Array.from({ length: BOXES }, (_, group) => {
      let value = 0;
      for (let i = 0; i < GROUP_BITS; i++)
        value = (value << 1) | (bits[group * GROUP_BITS + i] ?? 0);
      return value;
    });
  });
}

function crypt(block: Uint8Array, subkeys: readonly (readonly number[])[]): void {
  const { initial, final, combined } = tables();
  const bits = permute(toBits(block), initial);
  let left = toWord(bits, 0),
    right = toWord(bits, HALF_BITS);
  for (const subkey of subkeys) {
    const expanded = ((right >>> 1) | (right << (WORD_BITS - 1))) >>> 0;
    let mixed = 0;
    for (let group = 0; group < BOXES; group++) {
      const rotated =
        ((expanded << (GROUP_STEP * group)) | (expanded >>> (WORD_BITS - GROUP_STEP * group))) >>>
        0;
      const index = ((rotated >>> SIX_BIT_SHIFT) ^ (subkey[group] ?? 0)) & GROUP_MASK;
      mixed ^= combined[group]?.[index] ?? 0;
    }
    [left, right] = [right, (left ^ mixed) >>> 0];
  }
  const output = permute(
    Array.from({ length: BLOCK_BITS }, (_, i) => {
      const word = i < HALF_BITS ? right : left;
      return (word >>> (HALF_BITS - 1 - (i % HALF_BITS))) & 1;
    }),
    final,
  );
  for (let byte = 0; byte < BLOCK_BYTES; byte++) {
    let value = 0;
    for (let i = 0; i < BYTE_BITS; i++) value = (value << 1) | (output[byte * BYTE_BITS + i] ?? 0);
    block[byte] = value;
  }
}

export class Des implements BlockCipher {
  readonly blockBytes = BLOCK_BYTES;
  readonly #encrypt: number[][];
  readonly #decrypt: number[][];

  constructor(key: Uint8Array) {
    this.#encrypt = schedule(key);
    this.#decrypt = [...this.#encrypt].reverse();
  }

  encryptBlock(block: Uint8Array): void {
    crypt(block, this.#encrypt);
  }

  decryptBlock(block: Uint8Array): void {
    crypt(block, this.#decrypt);
  }
}

/** Three-key triple DES in encrypt-decrypt-encrypt order. */
export class TripleDes implements BlockCipher {
  readonly blockBytes = BLOCK_BYTES;
  readonly #first: Des;
  readonly #second: Des;
  readonly #third: Des;

  constructor(key: Uint8Array) {
    this.#first = new Des(key.subarray(0, BLOCK_BYTES));
    this.#second = new Des(key.subarray(FIRST_KEY_END, SECOND_KEY_END));
    this.#third = new Des(key.subarray(SECOND_KEY_END, THIRD_KEY_END));
  }

  encryptBlock(block: Uint8Array): void {
    this.#first.encryptBlock(block);
    this.#second.decryptBlock(block);
    this.#third.encryptBlock(block);
  }

  decryptBlock(block: Uint8Array): void {
    this.#third.decryptBlock(block);
    this.#second.encryptBlock(block);
    this.#first.decryptBlock(block);
  }
}
