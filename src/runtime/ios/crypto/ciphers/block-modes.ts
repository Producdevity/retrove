import type { BlockCipher } from "./bytes";
import { xorInto } from "./bytes";
import { CryptoStatus } from "../status";
import type { FinalResult, Transform } from "./transform";

export const BlockMode = { ECB: 1, CBC: 2 } as const;

function join(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
}

/** ECB and CBC with optional PKCS7 padding. */
export class BlockModes implements Transform {
  readonly #cipher: BlockCipher;
  readonly #decrypt: boolean;
  readonly #chained: boolean;
  readonly #padded: boolean;
  #chain: Uint8Array;
  #pending = new Uint8Array(0);

  constructor(
    cipher: BlockCipher,
    decrypt: boolean,
    mode: number,
    padded: boolean,
    iv: Uint8Array,
  ) {
    this.#cipher = cipher;
    this.#decrypt = decrypt;
    this.#chained = mode === BlockMode.CBC;
    this.#padded = padded;
    this.#chain = iv.slice();
  }

  reset(iv: Uint8Array): void {
    this.#chain = iv.slice();
    this.#pending = new Uint8Array(0);
  }

  #blocks(total: number): number {
    const size = this.#cipher.blockBytes,
      held = this.#decrypt && this.#padded && total > 0 && total % size === 0 ? 1 : 0;
    return Math.floor(total / size) - held;
  }

  updateLength(input: number): number {
    return this.#blocks(this.#pending.length + input) * this.#cipher.blockBytes;
  }

  outputLength(input: number, final: boolean): number {
    const size = this.#cipher.blockBytes,
      total = this.#pending.length + input;
    if (!final) return this.updateLength(input);
    if (!this.#padded) return Math.floor(total / size) * size;
    return this.#decrypt ? total : (Math.floor(total / size) + 1) * size;
  }

  #process(block: Uint8Array, chain: Uint8Array): Uint8Array {
    if (!this.#chained) {
      if (this.#decrypt) this.#cipher.decryptBlock(block);
      else this.#cipher.encryptBlock(block);
      return chain;
    }
    if (this.#decrypt) {
      const saved = block.slice();
      this.#cipher.decryptBlock(block);
      xorInto(block, chain);
      return saved;
    }
    xorInto(block, chain);
    this.#cipher.encryptBlock(block);
    return block.slice();
  }

  update(input: Uint8Array): Uint8Array {
    const size = this.#cipher.blockBytes,
      data = join(this.#pending, input),
      count = this.#blocks(data.length),
      output = data.slice(0, count * size);
    for (let index = 0; index < count; index++)
      this.#chain = this.#process(output.subarray(index * size, (index + 1) * size), this.#chain);
    this.#pending = data.slice(count * size);
    return output;
  }

  peekFinal(): FinalResult {
    const size = this.#cipher.blockBytes,
      empty = new Uint8Array(0);
    if (!this.#decrypt) {
      if (!this.#padded)
        return { status: this.#pending.length ? CryptoStatus.Alignment : 0, output: empty };
      const block = new Uint8Array(size).fill(size - this.#pending.length);
      block.set(this.#pending);
      this.#process(block, this.#chain);
      return { status: 0, output: block };
    }
    if (!this.#padded)
      return { status: this.#pending.length ? CryptoStatus.Alignment : 0, output: empty };
    if (this.#pending.length !== size) return { status: CryptoStatus.Alignment, output: empty };
    const block = this.#pending.slice();
    this.#process(block, this.#chain);
    const padding = block[size - 1] ?? 0;
    if (padding < 1 || padding > size || block.subarray(size - padding).some((b) => b !== padding))
      return { status: CryptoStatus.Decode, output: empty };
    return { status: 0, output: block.slice(0, size - padding) };
  }

  settle(): void {
    this.#pending = new Uint8Array(0);
  }
}
