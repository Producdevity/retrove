import { rotateLeft } from "../ciphers/bytes";

const BLOCK_BYTES = 64;
const OUTPUT_BYTES = 16;
const WORD_BYTES = 4;
const LENGTH_OFFSET = 56;
const LENGTH_BYTES = 8;
const BYTE_BITS = 8;
const BITS_RADIX = 0x1_0000_0000;
const WORDS = 16;
const STEPS = 16;
const ROUND_COUNT = 3;
const Start = { A: 0x67452301, B: 0xefcdab89, C: 0x98badcfe, D: 0x10325476 } as const;
const ROUND_ADD = { First: 0, Second: 0x5a827999, Third: 0x6ed9eba1 } as const;
const ADD = [ROUND_ADD.First, ROUND_ADD.Second, ROUND_ADD.Third];
const ORDER = [
  "0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15",
  "0 4 8 12 1 5 9 13 2 6 10 14 3 7 11 15",
  "0 8 4 12 2 10 6 14 1 9 5 13 3 11 7 15",
].map((row) => row.split(" ").map(Number));
const SHIFT = ["3 7 11 19", "3 5 9 13", "3 9 11 15"].map((row) => row.split(" ").map(Number));

function mix(round: number, b: number, c: number, d: number): number {
  if (round === 0) return (b & c) | (~b & d);
  if (round === 1) return (b & c) | (b & d) | (c & d);
  return b ^ c ^ d;
}

/** MD4 as RFC 1320 specifies it, exposing its state words and pending block. */
export class Md4 {
  readonly blockLen = BLOCK_BYTES;
  readonly outputLen = OUTPUT_BYTES;
  readonly buffer = new Uint8Array(BLOCK_BYTES);
  length = 0;
  pos = 0;
  words: number[] = [Start.A, Start.B, Start.C, Start.D];

  #process(block: Uint8Array): void {
    const view = new DataView(block.buffer, block.byteOffset, BLOCK_BYTES),
      x = Array.from({ length: WORDS }, (_, i) => view.getUint32(i * WORD_BYTES, true));
    let [a = 0, b = 0, c = 0, d = 0] = this.words;
    for (let round = 0; round < ROUND_COUNT; round++)
      for (let step = 0; step < STEPS; step++) {
        const word = x[ORDER[round]?.[step] ?? 0] ?? 0,
          shift = SHIFT[round]?.[step % WORD_BYTES] ?? 0;
        const next = rotateLeft((a + mix(round, b, c, d) + word + (ADD[round] ?? 0)) >>> 0, shift);
        [a, b, c, d] = [d, next, b, c];
      }
    const [w0 = 0, w1 = 0, w2 = 0, w3 = 0] = this.words;
    this.words = [(w0 + a) >>> 0, (w1 + b) >>> 0, (w2 + c) >>> 0, (w3 + d) >>> 0];
  }

  get(): number[] {
    return [...this.words];
  }

  set(...words: number[]): void {
    this.words = words;
  }

  clone(): Md4 {
    const copy = new Md4();
    copy.words = [...this.words];
    copy.buffer.set(this.buffer);
    copy.length = this.length;
    copy.pos = this.pos;
    return copy;
  }

  update(data: Uint8Array): this {
    for (const byte of data) {
      this.buffer[this.pos++] = byte;
      if (this.pos === BLOCK_BYTES) {
        this.#process(this.buffer);
        this.pos = 0;
      }
    }
    this.length += data.length;
    return this;
  }

  digest(): Uint8Array {
    const bits = this.length * BYTE_BITS,
      padding = (LENGTH_OFFSET - ((this.length + 1) % BLOCK_BYTES) + BLOCK_BYTES) % BLOCK_BYTES;
    const tail = new Uint8Array(1 + padding + LENGTH_BYTES),
      view = new DataView(tail.buffer);
    tail[0] = 1 << (BYTE_BITS - 1);
    view.setUint32(tail.length - LENGTH_BYTES, bits >>> 0, true);
    view.setUint32(tail.length - WORD_BYTES, Math.floor(bits / BITS_RADIX), true);
    this.update(tail);
    const output = new Uint8Array(OUTPUT_BYTES),
      result = new DataView(output.buffer);
    this.words.forEach((word, i) => result.setUint32(i * WORD_BYTES, word, true));
    return output;
  }
}

export const md4 = { blockLen: BLOCK_BYTES, outputLen: OUTPUT_BYTES, create: () => new Md4() };
