export const BLOCK_BYTES = 16;
const BYTE_MASK = 0xff;
const STATE_BYTES = 48;
const ROUNDS = 18;
const OUTPUT_BYTES = 16;
const MIX_OFFSET = OUTPUT_BYTES + OUTPUT_BYTES;
const SUBSTITUTION = Uint8Array.from(
  (
    "292e43c9a2d87c013d3654a1ecf0061362a705f3c0c7738c98932bd9bc4c82ca" +
    "1e9b573cfdd4e01667426f188a17e512be4ec4d6da9ede49a0fbf58ebb2fee7a" +
    "a968799115b2073f94c210890b225f21807f5d9a5a903227353ecce7bff79703" +
    "ff1930b348a5b5d1d75e922aac56aac64fb838d296a47db676fc6be29c7404f1" +
    "459d705964718720865bcf65e62da8021b6025adaeb0b9f61c46616934407e0f" +
    "5547a323dd51af3ac35cf9cebac5ea262c530d6e85288409d3dfcdf441814d52" +
    "6adc37c86cc1abfa24e17b080cbdb14a7888958be363e86de9cbd5fe3b001d39" +
    "f2efb70e6658d0e4a67772f8eb754b0a314450b48fed1f1adb998d339f118314"
  ).match(/../g) ?? [],
  (pair) => Number.parseInt(pair, 16),
);

/** MD2 with its running state and checksum kept as plain bytes. */
export class Md2 {
  readonly blockLen = BLOCK_BYTES;
  readonly outputLen = OUTPUT_BYTES;
  state = new Uint8Array(BLOCK_BYTES);
  checksum = new Uint8Array(BLOCK_BYTES);
  buffer = new Uint8Array(BLOCK_BYTES);
  pos = 0;

  #compress(block: Uint8Array): void {
    const work = new Uint8Array(STATE_BYTES);
    work.set(this.state);
    work.set(block, BLOCK_BYTES);
    for (let i = 0; i < BLOCK_BYTES; i++)
      work[MIX_OFFSET + i] = (this.state[i] ?? 0) ^ (block[i] ?? 0);
    let previous = 0;
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < STATE_BYTES; i++) {
        previous = (work[i] ?? 0) ^ (SUBSTITUTION[previous] ?? 0);
        work[i] = previous;
      }
      previous = (previous + round) & BYTE_MASK;
    }
    this.state = work.slice(0, BLOCK_BYTES);
    let last = this.checksum[BLOCK_BYTES - 1] ?? 0;
    for (let i = 0; i < BLOCK_BYTES; i++) {
      last = (this.checksum[i] ?? 0) ^ (SUBSTITUTION[(block[i] ?? 0) ^ last] ?? 0);
      this.checksum[i] = last;
    }
  }

  update(data: Uint8Array): this {
    for (const byte of data) {
      this.buffer[this.pos++] = byte;
      if (this.pos === BLOCK_BYTES) {
        this.#compress(this.buffer);
        this.pos = 0;
      }
    }
    return this;
  }

  digest(): Uint8Array {
    const padding = BLOCK_BYTES - this.pos;
    this.update(new Uint8Array(padding).fill(padding));
    this.#compress(this.checksum.slice());
    return this.state.slice();
  }
}

export const md2 = { blockLen: BLOCK_BYTES, outputLen: OUTPUT_BYTES, create: () => new Md2() };
