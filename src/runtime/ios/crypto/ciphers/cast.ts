import {
  BYTE_MASK,
  BYTE_VALUES,
  WORD_BYTES,
  decodeBase64,
  numberTable,
  readBigEndian,
  rotateLeft,
  writeBigEndian,
  type BlockCipher,
} from "./bytes";
import { CAST_BOXES_BASE64 } from "./cast-tables";

const BLOCK_BYTES = 8;
const FULL_ROUNDS = 16;
const SHORT_ROUNDS = 12;
const SHORT_KEY_BYTES = 10;
const KEY_BYTES = 16;
const ROTATE_MASK = 0x1f;
const KEYS_PER_GROUP = 4;
const GROUPS_PER_CYCLE = 4;
const CYCLES = 2;
const ROUND_KINDS = 3;
const ROW_FIELDS = 7;
const KEY_FIELDS = 5;
const KEY_EXTRA = 4;
const KeyBox = { A: 5, B: 6, C: 7, D: 8 } as const;
const Lane = { A: 0, B: 1, C: 2, D: 3 } as const;
const Position = { Second: 16, Third: 8 } as const;
const Box = { One: 1, Two: 2, Three: 3, Four: 4 } as const;

/** Per row: base word, four byte indexes for boxes five to eight, extra box and byte index. */
const Z_STEP = "0 13 15 12 14 7 8  2 0 2 1 3 8 10  3 7 6 5 4 5 9  1 10 9 11 8 6 11";
const X_STEP = "2 5 7 4 6 7 0  0 0 2 1 3 8 2  1 7 6 5 4 5 1  3 10 9 11 8 6 3";
/** Per key: four byte indexes for boxes five to eight and the extra byte index. */
const KEY_GROUPS = [
  "8 9 7 6 2  10 11 5 4 6  12 13 3 2 9  14 15 1 0 12",
  "3 2 12 13 8  1 0 14 15 13  7 6 8 9 3  5 4 10 11 7",
  "3 2 12 13 9  1 0 14 15 12  7 6 8 9 2  5 4 10 11 6",
  "8 9 7 6 3  10 11 5 4 7  12 13 3 2 8  14 15 1 0 13",
] as const;

let shared: Uint32Array | undefined;
function boxes(): Uint32Array {
  if (!shared) {
    const bytes = decodeBase64(CAST_BOXES_BASE64),
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    shared = Uint32Array.from({ length: bytes.length / WORD_BYTES }, (_, i) =>
      view.getUint32(i * WORD_BYTES, true),
    );
  }
  return shared;
}

/** Reads box one to eight at a byte index. */
function lookup(box: number, byte: number): number {
  return boxes()[(box - 1) * BYTE_VALUES + (byte & BYTE_MASK)] ?? 0;
}

function step(table: string, self: Uint8Array, other: Uint8Array): void {
  const fields = numberTable(table);
  for (let row = 0; row < GROUPS_PER_CYCLE; row++) {
    const [base = 0, a = 0, b = 0, c = 0, d = 0, extraBox = 0, extraIndex = 0] = fields.slice(
      row * ROW_FIELDS,
      (row + 1) * ROW_FIELDS,
    );
    const source = row === 0 ? other : self;
    const value =
      readBigEndian(other, base * WORD_BYTES) ^
      lookup(KeyBox.A, source[a] ?? 0) ^
      lookup(KeyBox.B, source[b] ?? 0) ^
      lookup(KeyBox.C, source[c] ?? 0) ^
      lookup(KeyBox.D, source[d] ?? 0) ^
      lookup(extraBox, other[extraIndex] ?? 0);
    writeBigEndian(self, row * WORD_BYTES, value >>> 0);
  }
}

function derive(group: string, source: Uint8Array): number[] {
  const fields = numberTable(group);
  return Array.from({ length: KEYS_PER_GROUP }, (_, key) => {
    const at = (offset: number) => source[fields[key * KEY_FIELDS + offset] ?? 0] ?? 0;
    return (
      (lookup(KeyBox.A, at(Lane.A)) ^
        lookup(KeyBox.B, at(Lane.B)) ^
        lookup(KeyBox.C, at(Lane.C)) ^
        lookup(KeyBox.D, at(Lane.D)) ^
        lookup(KeyBox.A + key, at(KEY_EXTRA))) >>>
      0
    );
  });
}

function schedule(key: Uint8Array): number[] {
  const x = new Uint8Array(KEY_BYTES),
    z = new Uint8Array(KEY_BYTES),
    keys: number[] = [];
  x.set(key.subarray(0, KEY_BYTES));
  for (let cycle = 0; cycle < CYCLES; cycle++) {
    step(Z_STEP, z, x);
    keys.push(...derive(KEY_GROUPS[Lane.A], z));
    step(X_STEP, x, z);
    keys.push(...derive(KEY_GROUPS[Lane.B], x));
    step(Z_STEP, z, x);
    keys.push(...derive(KEY_GROUPS[Lane.C], z));
    step(X_STEP, x, z);
    keys.push(...derive(KEY_GROUPS[Lane.D], x));
  }
  return keys;
}

function round(index: number, data: number, mask: number, rotation: number): number {
  const kind = index % ROUND_KINDS;
  const mixed = rotateLeft(
    (kind === 0 ? mask + data : kind === 1 ? mask ^ data : mask - data) >>> 0,
    rotation,
  );
  const a = mixed >>> (Position.Second + Position.Third),
    b = mixed >>> Position.Second,
    c = mixed >>> Position.Third,
    d = mixed;
  const [one, two, three, four] = [
    lookup(Box.One, a),
    lookup(Box.Two, b),
    lookup(Box.Three, c),
    lookup(Box.Four, d),
  ];
  const result =
    kind === 0
      ? ((one ^ two) - three + four) | 0
      : kind === 1
        ? ((one - two + three) ^ four) | 0
        : (((one + two) ^ three) - four) | 0;
  return result >>> 0;
}

export class Cast implements BlockCipher {
  readonly blockBytes = BLOCK_BYTES;
  readonly #masks: number[];
  readonly #rotations: number[];
  readonly #rounds: number;

  constructor(key: Uint8Array) {
    const keys = schedule(key);
    this.#masks = keys.slice(0, FULL_ROUNDS);
    this.#rotations = keys.slice(FULL_ROUNDS).map((value) => value & ROTATE_MASK);
    this.#rounds = key.length <= SHORT_KEY_BYTES ? SHORT_ROUNDS : FULL_ROUNDS;
  }

  #f(index: number, data: number): number {
    return round(index, data, this.#masks[index] ?? 0, this.#rotations[index] ?? 0);
  }

  encryptBlock(block: Uint8Array): void {
    let left = readBigEndian(block, 0),
      right = readBigEndian(block, WORD_BYTES);
    for (let index = 0; index < this.#rounds; index++)
      [left, right] = [right, (left ^ this.#f(index, right)) >>> 0];
    writeBigEndian(block, 0, right);
    writeBigEndian(block, WORD_BYTES, left);
  }

  decryptBlock(block: Uint8Array): void {
    let right = readBigEndian(block, 0),
      left = readBigEndian(block, WORD_BYTES);
    for (let index = this.#rounds - 1; index >= 0; index--)
      [left, right] = [(right ^ this.#f(index, left)) >>> 0, left];
    writeBigEndian(block, 0, left);
    writeBigEndian(block, WORD_BYTES, right);
  }
}
