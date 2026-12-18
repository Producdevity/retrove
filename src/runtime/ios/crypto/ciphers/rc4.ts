import { BYTE_MASK, BYTE_VALUES, type StreamCipher } from "./bytes";

export class Rc4 implements StreamCipher {
  readonly #state = Uint8Array.from({ length: BYTE_VALUES }, (_, i) => i);
  #i = 0;
  #j = 0;

  constructor(key: Uint8Array) {
    let j = 0;
    for (let i = 0; i < BYTE_VALUES; i++) {
      j = (j + (this.#state[i] ?? 0) + (key[i % key.length] ?? 0)) & BYTE_MASK;
      this.#swap(i, j);
    }
  }

  #swap(a: number, b: number): void {
    const held = this.#state[a] ?? 0;
    this.#state[a] = this.#state[b] ?? 0;
    this.#state[b] = held;
  }

  process(input: Uint8Array): Uint8Array {
    const output = new Uint8Array(input.length);
    for (let index = 0; index < input.length; index++) {
      this.#i = (this.#i + 1) & BYTE_MASK;
      this.#j = (this.#j + (this.#state[this.#i] ?? 0)) & BYTE_MASK;
      this.#swap(this.#i, this.#j);
      const stream =
        this.#state[((this.#state[this.#i] ?? 0) + (this.#state[this.#j] ?? 0)) & BYTE_MASK] ?? 0;
      output[index] = (input[index] ?? 0) ^ stream;
    }
    return output;
  }
}
