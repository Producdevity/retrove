import { BYTE_MASK, type BlockCipher, type StreamCipher } from "./bytes";
import type { FinalResult, Transform } from "./transform";

export const StreamMode = { CFB: 3, CTR: 4, OFB: 7, CFB8: 10 } as const;
const EMPTY = new Uint8Array(0);

/** The counter is the low eight bytes of the block; a carry never reaches the nonce half. */
const COUNTER_BYTES = 8;

function increment(counter: Uint8Array): void {
  const low = Math.max(counter.length - COUNTER_BYTES, 0);
  for (let index = counter.length - 1; index >= low; index--) {
    counter[index] = ((counter[index] ?? 0) + 1) & BYTE_MASK;
    if (counter[index]) return;
  }
}

/** CFB, CFB8, CTR and OFB; none of them buffer input or pad. */
export class StreamModes implements Transform {
  readonly #cipher: BlockCipher;
  readonly #decrypt: boolean;
  readonly #mode: number;
  #register: Uint8Array;
  #keystream: Uint8Array;
  #used: number;

  constructor(cipher: BlockCipher, decrypt: boolean, mode: number, iv: Uint8Array) {
    this.#cipher = cipher;
    this.#decrypt = decrypt;
    this.#mode = mode;
    this.#register = iv.slice();
    this.#keystream = new Uint8Array(cipher.blockBytes);
    this.#used = cipher.blockBytes;
  }

  reset(iv: Uint8Array): void {
    this.#register = iv.slice();
    this.#used = this.#cipher.blockBytes;
  }

  outputLength(input: number): number {
    return input;
  }

  updateLength(input: number): number {
    return input;
  }

  #refill(): void {
    this.#keystream = this.#register.slice();
    this.#cipher.encryptBlock(this.#keystream);
    this.#used = 0;
    if (this.#mode === StreamMode.CTR) increment(this.#register);
    else if (this.#mode === StreamMode.OFB) this.#register = this.#keystream.slice();
  }

  update(input: Uint8Array): Uint8Array {
    const output = new Uint8Array(input.length),
      size = this.#cipher.blockBytes;
    for (let index = 0; index < input.length; index++) {
      const byte = input[index] ?? 0;
      if (this.#mode === StreamMode.CFB8) {
        const mask = this.#register.slice();
        this.#cipher.encryptBlock(mask);
        const result = byte ^ (mask[0] ?? 0);
        this.#register.copyWithin(0, 1);
        this.#register[size - 1] = this.#decrypt ? byte : result;
        output[index] = result;
        continue;
      }
      if (this.#used === size) this.#refill();
      const result = byte ^ (this.#keystream[this.#used] ?? 0);
      if (this.#mode === StreamMode.CFB) this.#register[this.#used] = this.#decrypt ? byte : result;
      this.#used++;
      output[index] = result;
    }
    return output;
  }

  peekFinal(): FinalResult {
    return { status: 0, output: EMPTY };
  }

  settle(): void {}
}

/** RC4 as a mode: a keystream that restarts on reset. */
export class StreamCipherTransform implements Transform {
  readonly #create: () => StreamCipher;
  #cipher: StreamCipher;

  constructor(create: () => StreamCipher) {
    this.#create = create;
    this.#cipher = create();
  }

  reset(): void {
    this.#cipher = this.#create();
  }

  outputLength(input: number): number {
    return input;
  }

  updateLength(input: number): number {
    return input;
  }

  update(input: Uint8Array): Uint8Array {
    return this.#cipher.process(input);
  }

  peekFinal(): FinalResult {
    return { status: 0, output: EMPTY };
  }

  settle(): void {}
}
