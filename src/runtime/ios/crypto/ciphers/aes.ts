import {
  numberTable,
  BYTE_VALUES,
  BYTE_BITS,
  BYTE_MASK,
  WORD_BYTES,
  type BlockCipher,
} from "./bytes";

const BLOCK_BYTES = 16;
const REDUCTION = 0x11b;
const HIGH_BIT = 0x80;
const AFFINE_CONSTANT = 0x63;
const ROUND_OFFSET = 6;
const AES256_KEY_WORDS = 8;
const DOUBLE = 2;
const Rows = 4;
const Coefficient = {
  Encrypt: numberTable("2 3 1 1"),
  Decrypt: numberTable("14 11 13 9"),
};

function multiply(left: number, right: number): number {
  let product = 0,
    factor = left,
    remaining = right;
  while (remaining) {
    if (remaining & 1) product ^= factor;
    factor = (factor << 1) ^ (factor & HIGH_BIT ? REDUCTION : 0);
    remaining >>>= 1;
  }
  return product & BYTE_MASK;
}

function rotateByte(value: number, count: number): number {
  return ((value << count) | (value >>> (BYTE_BITS - count))) & BYTE_MASK;
}

interface Tables {
  readonly forward: Uint8Array;
  readonly inverse: Uint8Array;
  readonly encrypt: readonly Uint8Array[];
  readonly decrypt: readonly Uint8Array[];
}

function buildTables(): Tables {
  const forward = new Uint8Array(BYTE_VALUES),
    inverse = new Uint8Array(BYTE_VALUES);
  for (let value = 0; value < BYTE_VALUES; value++) {
    let reciprocal = 0;
    for (let candidate = 1; candidate < BYTE_VALUES && value; candidate++)
      if (multiply(value, candidate) === 1) reciprocal = candidate;
    let mixed = reciprocal ^ AFFINE_CONSTANT;
    for (let turn = 1; turn <= Rows; turn++) mixed ^= rotateByte(reciprocal, turn);
    forward[value] = mixed;
    inverse[mixed] = value;
  }
  const column = (coefficients: readonly number[]) =>
    coefficients.map((coefficient) =>
      Uint8Array.from({ length: BYTE_VALUES }, (_, value) => multiply(value, coefficient)),
    );
  return {
    forward,
    inverse,
    encrypt: column(Coefficient.Encrypt),
    decrypt: column(Coefficient.Decrypt),
  };
}

let shared: Tables | undefined;
function tables(): Tables {
  shared ??= buildTables();
  return shared;
}

function expandKey(key: Uint8Array, sbox: Uint8Array): Uint8Array {
  const keyWords = key.length / WORD_BYTES,
    rounds = keyWords + ROUND_OFFSET,
    total = (rounds + 1) * Rows,
    words = new Uint8Array(total * WORD_BYTES);
  words.set(key);
  let rcon = 1;
  for (let word = keyWords; word < total; word++) {
    const previous = words.slice((word - 1) * WORD_BYTES, word * WORD_BYTES);
    if (word % keyWords === 0) {
      previous.set([...previous.subarray(1), previous[0] ?? 0]);
      for (let i = 0; i < WORD_BYTES; i++) previous[i] = sbox[previous[i] ?? 0] ?? 0;
      previous[0] = (previous[0] ?? 0) ^ rcon;
      rcon = multiply(rcon, DOUBLE);
    } else if (keyWords === AES256_KEY_WORDS && word % keyWords === WORD_BYTES) {
      for (let i = 0; i < WORD_BYTES; i++) previous[i] = sbox[previous[i] ?? 0] ?? 0;
    }
    for (let i = 0; i < WORD_BYTES; i++)
      words[word * WORD_BYTES + i] =
        (words[(word - keyWords) * WORD_BYTES + i] ?? 0) ^ (previous[i] ?? 0);
  }
  return words;
}

export class Aes implements BlockCipher {
  readonly blockBytes = BLOCK_BYTES;
  readonly #schedule: Uint8Array;
  readonly #rounds: number;

  constructor(key: Uint8Array) {
    this.#schedule = expandKey(key, tables().forward);
    this.#rounds = key.length / WORD_BYTES + ROUND_OFFSET;
  }

  #addKey(state: Uint8Array, round: number): void {
    for (let i = 0; i < BLOCK_BYTES; i++)
      state[i] = (state[i] ?? 0) ^ (this.#schedule[round * BLOCK_BYTES + i] ?? 0);
  }

  encryptBlock(block: Uint8Array): void {
    const { forward, encrypt } = tables();
    this.#addKey(block, 0);
    for (let round = 1; round <= this.#rounds; round++) {
      substitute(block, forward);
      shiftRows(block, 1);
      if (round < this.#rounds) mixColumns(block, encrypt);
      this.#addKey(block, round);
    }
  }

  decryptBlock(block: Uint8Array): void {
    const { inverse, decrypt } = tables();
    this.#addKey(block, this.#rounds);
    for (let round = this.#rounds - 1; round >= 0; round--) {
      shiftRows(block, -1);
      substitute(block, inverse);
      this.#addKey(block, round);
      if (round > 0) mixColumns(block, decrypt);
    }
  }
}

function substitute(state: Uint8Array, box: Uint8Array): void {
  for (let i = 0; i < BLOCK_BYTES; i++) state[i] = box[state[i] ?? 0] ?? 0;
}

function shiftRows(state: Uint8Array, direction: 1 | -1): void {
  const copy = state.slice();
  for (let column = 0; column < Rows; column++)
    for (let row = 0; row < Rows; row++)
      state[column * Rows + row] =
        copy[((column + direction * row + Rows * Rows) % Rows) * Rows + row] ?? 0;
}

function mixColumns(state: Uint8Array, multiples: readonly Uint8Array[]): void {
  for (let column = 0; column < Rows; column++) {
    const input = state.slice(column * Rows, (column + 1) * Rows);
    for (let row = 0; row < Rows; row++) {
      let value = 0;
      for (let index = 0; index < Rows; index++)
        value ^= multiples[(index - row + Rows) % Rows]?.[input[index] ?? 0] ?? 0;
      state[column * Rows + row] = value;
    }
  }
}
