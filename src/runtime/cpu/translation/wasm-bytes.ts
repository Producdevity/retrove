const Leb = {
  Payload: 0x7f,
  Continue: 0x80,
  Sign: 0x40,
  Radix: 128,
  Bits: 7,
  /** Of an unsigned 32-bit value. */
  MaximumBytes: 5,
} as const;
const Limit = {
  Byte: 0xff,
  Unsigned: 0xffffffff,
  SignedMinimum: -0x80000000,
  SignedMaximum: 0x7fffffff,
  WordRange: 0x100000000,
  WordBytes: 4,
  ByteBits: 8,
} as const;
const Wide = {
  Bits: 64,
  Payload: 0x7fn,
  Shift: 7n,
  Zero: 0n,
  MinusOne: -1n,
} as const;

const INITIAL_CAPACITY = 64;
const GROWTH = 2;
const EMPTY = new Uint8Array(0);
const utf8 = new TextEncoder();

/** Byte sink with the LEB128 and vector encodings of the Wasm binary format. */
export class Bytes {
  #buffer = EMPTY;
  #length = 0;

  /** `capacity` is what the first write reserves; more grows from there. */
  constructor(private readonly capacity = INITIAL_CAPACITY) {}

  get length(): number {
    return this.#length;
  }

  /** The bytes written so far, as a view that later writes may detach from the sink. */
  get values(): Uint8Array<ArrayBuffer> {
    return this.#buffer.subarray(0, this.#length);
  }

  #reserve(extra: number): void {
    const needed = this.#length + extra;
    if (needed <= this.#buffer.length) return;
    const grown = new Uint8Array(Math.max(needed, this.capacity, this.#buffer.length * GROWTH));
    grown.set(this.values);
    this.#buffer = grown;
  }

  #push(value: number): void {
    this.#reserve(1);
    this.#buffer[this.#length++] = value;
  }

  byte(...values: number[]): this {
    for (const value of values) {
      if (!Number.isInteger(value) || value < 0 || value > Limit.Byte)
        throw new RangeError("Invalid byte " + value);
      this.#push(value);
    }
    return this;
  }

  append(values: Uint8Array | readonly number[]): this {
    this.#reserve(values.length);
    this.#buffer.set(values, this.#length);
    this.#length += values.length;
    return this;
  }

  /** Little-endian 32-bit word. */
  word(value: number): this {
    for (let index = 0; index < Limit.WordBytes; index++)
      this.#push((value >>> (index * Limit.ByteBits)) & Limit.Byte);
    return this;
  }

  unsigned(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > Limit.Unsigned)
      throw new RangeError("Invalid unsigned integer");
    let rest = value;
    do {
      let next = rest & Leb.Payload;
      rest = Math.floor(rest / Leb.Radix);
      if (rest) next |= Leb.Continue;
      this.#push(next);
    } while (rest);
    return this;
  }

  signed(value: number): this {
    if (!Number.isInteger(value) || value < Limit.SignedMinimum || value > Limit.Unsigned)
      throw new RangeError("Invalid signed integer");
    let rest = value > Limit.SignedMaximum ? value - Limit.WordRange : value;
    for (;;) {
      const next = rest & Leb.Payload;
      rest >>= Leb.Bits;
      const done = (rest === 0 && !(next & Leb.Sign)) || (rest === -1 && !!(next & Leb.Sign));
      this.#push(done ? next : next | Leb.Continue);
      if (done) return this;
    }
  }

  signed64(value: bigint): this {
    let rest = BigInt.asIntN(Wide.Bits, value);
    for (;;) {
      const next = Number(rest & Wide.Payload);
      rest >>= Wide.Shift;
      const done =
        (rest === Wide.Zero && !(next & Leb.Sign)) ||
        (rest === Wide.MinusOne && !!(next & Leb.Sign));
      this.#push(done ? next : next | Leb.Continue);
      if (done) return this;
    }
  }

  name(text: string): this {
    const bytes = utf8.encode(text);
    this.unsigned(bytes.length);
    return this.append(bytes);
  }

  vector(items: readonly Bytes[]): this {
    this.unsigned(items.length);
    this.#reserve(items.reduce((sum, item) => sum + item.length, 0));
    for (const item of items) this.append(item.values);
    return this;
  }

  sized(content: Bytes): this {
    this.#reserve(Leb.MaximumBytes + content.length);
    return this.unsigned(content.length).append(content.values);
  }
}
