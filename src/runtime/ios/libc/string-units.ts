import { fill, move, read32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { ADDRESS_SPACE } from "./guest-imports";
import { asciiLower } from "./rune-locale";

const PAGE = 4096;
const CHUNK_BYTES = 256;
export const Width = { Narrow: 1, Wide: WORD_BYTES } as const;

export interface Scanned {
  n: number;
  found: boolean;
}

const WORD_OFFSET = WORD_BYTES - 1;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;

/**
 * Reads a string one unit at a time through whole aligned words: a word never crosses a page, so
 * reading stops in the page that holds the terminator.
 */
export class UnitReader {
  #word = 0;
  #loaded = -1;
  constructor(
    private readonly cpu: GuestMemory,
    public at: number,
    readonly width: number,
  ) {
    if (width === Width.Wide && at % WORD_BYTES) throw new Error("Unaligned wchar_t string");
  }
  next(): number {
    const { at, width } = this,
      offset = at & WORD_OFFSET,
      word = at - offset;
    if (word !== this.#loaded) {
      if (at >= ADDRESS_SPACE) throw new Error("Unterminated guest string");
      this.#word = read32(this.cpu, word);
      this.#loaded = word;
    }
    this.at = at + width;
    return width === Width.Wide
      ? this.#word | 0
      : (this.#word >>> (offset * BYTE_BITS)) & BYTE_MASK;
  }
}

export class GuestStrings {
  constructor(private readonly cpu: GuestMemory) {}

  // Read one mapped page at a time. A bounded, unterminated string can legally
  // end at the last byte of a page; strlen and wchar_t functions end at NUL.
  *units(address: number, width: number, maximum = Infinity): Generator<number, void> {
    if (width === Width.Wide && address % WORD_BYTES) throw new Error("Unaligned wchar_t string");
    for (let count = 0; count < maximum;) {
      const at = address + count * width;
      if (at >= ADDRESS_SPACE) throw new Error("Unterminated guest string");
      const size = Math.min(CHUNK_BYTES, PAGE - (at % PAGE), (maximum - count) * width);
      const bytes = this.cpu.read(at, size);
      const words =
        width === Width.Wide ? new DataView(bytes.buffer, bytes.byteOffset, size) : undefined;
      for (let offset = 0; offset < size; offset += width) {
        yield words ? words.getInt32(offset, true) : (bytes[offset] ?? 0);
        count++;
      }
    }
  }

  length(address: number, width: number, limit = Infinity): number {
    if (width === Width.Narrow && this.cpu.stringLength) {
      const size = Math.min(limit, ADDRESS_SPACE - address),
        found = this.cpu.stringLength(address, size);
      if (found >= 0) return found;
      if (size < limit) throw new Error("Unterminated guest string");
      return limit;
    }
    const reader = new UnitReader(this.cpu, address, width);
    let n = 0;
    while (n < limit && reader.next()) n++;
    return n;
  }

  compare(left: number, right: number, width: number, limit = Infinity, fold = false): number {
    const near = new UnitReader(this.cpu, left, width),
      far = new UnitReader(this.cpu, right, width);
    for (let count = 0; count < limit; count++) {
      let a = near.next(),
        b = far.next();
      if (fold) {
        a = asciiLower(a);
        b = asciiLower(b);
      }
      if (a !== b) return a < b ? -1 : 1;
      if (!a) break;
    }
    return 0;
  }

  copy(
    dest: number,
    source: number,
    width: number,
    limit: number | undefined,
    append: boolean,
    checkedSize = Infinity,
  ): number {
    const old = append ? this.length(dest, width) : 0;
    const n = this.length(source, width, limit);
    const write = append || limit === undefined ? n + 1 : limit;
    if (old + write > checkedSize) throw new Error("Guest string copy exceeds destination size");
    const address = dest + old * width;
    if (n) move(this.cpu, address, source, n * width);
    if (write > n) fill(this.cpu, address + n * width, 0, (write - n) * width);
    return dest;
  }

  findChar(address: number, value: number, width: number, last = false, limit?: number): number {
    const reader = new UnitReader(this.cpu, address, width);
    let previous = 0;
    for (let count = 0; limit === undefined || count < limit; count++) {
      const { at } = reader,
        c = reader.next();
      if (c === value) {
        previous = at;
        if (!last) return at;
      }
      if (!c && limit === undefined) break;
    }
    return previous;
  }

  members(address: number, width: number): Set<number> {
    const set = new Set<number>(),
      reader = new UnitReader(this.cpu, address, width);
    for (let c = reader.next(); c; c = reader.next()) set.add(c);
    return set;
  }

  scan(address: number, width: number, set: Set<number>): Scanned {
    const reader = new UnitReader(this.cpu, address, width);
    for (let n = 0; ; n++) {
      const c = reader.next();
      if (!c || set.has(c)) return { n, found: c !== 0 };
    }
  }

  substring(haystack: number, needle: number, width: number, limit = Infinity): number {
    const pattern: number[] = [],
      wanted = new UnitReader(this.cpu, needle, width);
    for (let c = wanted.next(); c; c = wanted.next()) pattern.push(c);
    if (!pattern.length) return haystack;
    // KMP also handles repeated prefixes without rescanning the guest memory.
    const prefix = new Uint32Array(pattern.length);
    for (let i = 1, j = 0; i < pattern.length; i++) {
      while (j && pattern[i] !== pattern[j]) j = prefix[j - 1] ?? 0;
      if (pattern[i] === pattern[j]) j++;
      prefix[i] = j;
    }
    const reader = new UnitReader(this.cpu, haystack, width);
    let j = 0;
    for (let count = 0; count < limit; count++) {
      const c = reader.next();
      if (!c) break;
      while (j && c !== pattern[j]) j = prefix[j - 1] ?? 0;
      if (c === pattern[j] && ++j === pattern.length) return reader.at - j * width;
    }
    return 0;
  }
}
