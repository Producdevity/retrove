const BITS_PER_BYTE = 8;
const TWO = 2;
const LAST_BIT = BITS_PER_BYTE - 1;
/** An Exp-Golomb code longer than this does not fit 32 bits. */
const MAX_PREFIX = 31;
/** In a NAL unit, two zero bytes are followed by a 3 where data could look like a start code. */
const ESCAPE = 3;
const ZEROS_BEFORE_ESCAPE = 2;

/** The bytes of a NAL unit without the emulation prevention bytes. */
export function unescaped(unit: Uint8Array): Uint8Array {
  let zeros = 0;
  return unit.filter((byte) => {
    if (zeros >= ZEROS_BEFORE_ESCAPE && byte === ESCAPE) {
      zeros = 0;
      return false;
    }
    zeros = byte ? 0 : zeros + 1;
    return true;
  });
}

/** Reads the fields of an H.264 parameter set; throws a RangeError past the end. */
export class BitReader {
  private position = 0;
  constructor(private readonly bytes: Uint8Array) {}
  bit(): number {
    const byte = this.bytes[Math.floor(this.position / BITS_PER_BYTE)];
    if (byte === undefined) throw new RangeError("The parameter set is too short.");
    return (byte >> (LAST_BIT - (this.position++ % BITS_PER_BYTE))) & 1;
  }
  flag(): boolean {
    return this.bit() === 1;
  }
  bits(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index++) value = value + value + this.bit();
    return value;
  }
  /** ue(v) */
  unsigned(): number {
    let prefix = 0;
    while (!this.bit()) if (++prefix > MAX_PREFIX) throw new RangeError("Invalid Exp-Golomb code.");
    const base = TWO ** prefix - 1;
    return base + this.bits(prefix);
  }
  /** se(v) */
  signed(): number {
    const code = this.unsigned(),
      size = Math.ceil(code / TWO);
    return code % TWO ? size : -size;
  }
}
