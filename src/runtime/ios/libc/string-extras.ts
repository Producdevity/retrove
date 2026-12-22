import { fill, move, read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno } from "./bsd-errno";
import { i64 } from "./float-words";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { asciiLower } from "./rune-locale";
import { GuestStrings, Width } from "./string-units";

const BYTE_MASK = 0xff;
const RSIZE_MAX = 0x7fff_ffff;
const ONE = 1n;
const WIDE_BITS = 64;
const WORD_BITS = 32;
const SWAP_UNIT = 2;
const Arg = { Second: 1, Third: 2, Fourth: 3 } as const;

/** Bit position (1-based) of the lowest set bit, or 0. */
function lowestSet(value: bigint, bits: number): number {
  for (let index = 0; index < bits; index++) if ((value >> BigInt(index)) & ONE) return index + 1;
  return 0;
}

/** Bit position (1-based) of the highest set bit, or 0. */
function highestSet(value: bigint, bits: number): number {
  for (let index = bits - 1; index >= 0; index--)
    if ((value >> BigInt(index)) & ONE) return index + 1;
  return 0;
}

function bytesOf(cpu: GuestMemory, address: number, length: number): Uint8Array {
  return length ? cpu.read(address, length) : new Uint8Array(0);
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, fold: boolean): number {
  const lower = (value: number): number => (fold ? asciiLower(value) : value);
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    let match = true;
    for (let offset = 0; match && offset < needle.length; offset++)
      match = lower(haystack[start + offset] ?? 0) === lower(needle[offset] ?? 0);
    if (match) return start;
  }
  return -1;
}

export function stringExtraImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc">,
): Record<string, GuestImport> {
  const strings = new GuestStrings(cpu);
  const length = (address: number, limit?: number): number =>
    strings.length(address, Width.Narrow, limit);
  const text = (address: number): Uint8Array => bytesOf(cpu, address, length(address));
  const copyBounded = (dest: number, source: number, size: number): number => {
    const sourceLength = length(source);
    if (size) {
      const kept = Math.min(sourceLength, size - 1);
      move(cpu, dest, source, kept);
      cpu.write(dest + kept, Uint8Array.of(0));
    }
    return sourceLength;
  };
  const find = (a: (n: number) => number, last: boolean): number =>
    strings.findChar(a(0), a(Arg.Second) & BYTE_MASK, Width.Narrow, last);
  return {
    _index: (a) => find(a, false),
    _rindex: (a) => find(a, true),
    _strspn: (a) => {
      const accept = strings.members(a(Arg.Second), Width.Narrow);
      let count = 0;
      for (const c of strings.units(a(0), Width.Narrow)) {
        if (!c || !accept.has(c)) break;
        count++;
      }
      return count;
    },
    _strnlen: (a) => length(a(0), a(Arg.Second)),
    _strlcpy: (a) => copyBounded(a(0), a(Arg.Second), a(Arg.Third)),
    _strlcat: (a) => {
      const size = a(Arg.Third),
        destLength = length(a(0), size);
      if (destLength === size) return size + length(a(Arg.Second));
      return destLength + copyBounded(a(0) + destLength, a(Arg.Second), size - destLength);
    },
    _stpcpy: (a) => {
      strings.copy(a(0), a(Arg.Second), Width.Narrow, undefined, false);
      return a(0) + length(a(Arg.Second));
    },
    _stpncpy: (a) => {
      strings.copy(a(0), a(Arg.Second), Width.Narrow, a(Arg.Third), false);
      return a(0) + length(a(Arg.Second), a(Arg.Third));
    },
    _strndup: (a) => {
      const size = length(a(0), a(Arg.Second)),
        copy = heap.alloc(size + 1);
      if (!copy) return 0;
      move(cpu, copy, a(0), size);
      cpu.write(copy + size, Uint8Array.of(0));
      return copy;
    },
    _strcasestr: (a) => {
      const at = indexOf(text(a(0)), text(a(Arg.Second)), true);
      return at < 0 ? 0 : a(0) + at;
    },
  };
}

/** Byte-range functions: memset_s, bcmp, bcopy, memmem, memccpy and swab. */
export function byteExtraImports(cpu: GuestMemory): Record<string, GuestImport> {
  return {
    _bcmp: (a) => {
      const left = bytesOf(cpu, a(0), a(Arg.Third)),
        right = bytesOf(cpu, a(Arg.Second), a(Arg.Third));
      return Number(left.some((value, index) => value !== right[index]));
    },
    _memset_s: (a) => {
      const room = a(Arg.Second),
        wanted = a(Arg.Fourth);
      if (!a(0)) return Errno.Invalid;
      if (room > RSIZE_MAX) return Errno.TooBig;
      fill(cpu, a(0), a(Arg.Third) & BYTE_MASK, Math.min(room, wanted));
      return wanted > room ? Errno.Overflow : 0;
    },
    _bcopy: (a) => {
      move(cpu, a(Arg.Second), a(0), a(Arg.Third));
    },
    _memmem: (a) => {
      const needle = bytesOf(cpu, a(Arg.Third), a(Arg.Fourth));
      if (!needle.length) return a(0);
      const at = indexOf(bytesOf(cpu, a(0), a(Arg.Second)), needle, false);
      return at < 0 ? 0 : a(0) + at;
    },
    _memccpy: (a) => {
      const wanted = a(Arg.Third) & BYTE_MASK,
        source = bytesOf(cpu, a(Arg.Second), a(Arg.Fourth)),
        stop = source.indexOf(wanted),
        count = stop < 0 ? source.length : stop + 1;
      cpu.write(a(0), source.slice(0, count));
      return stop < 0 ? 0 : a(0) + count;
    },
    _swab: (a) => {
      const count = a(Arg.Third) & ~1,
        source = bytesOf(cpu, a(0), count).slice(),
        swapped = new Uint8Array(count);
      for (let index = 0; index < count; index += SWAP_UNIT) {
        swapped[index] = source[index + 1] ?? 0;
        swapped[index + 1] = source[index] ?? 0;
      }
      if (count) cpu.write(a(Arg.Second), swapped);
    },
  };
}

export function bitScanImports(): Record<string, GuestImport> {
  return {
    _ffs: (a) => lowestSet(BigInt(a(0) >>> 0), WORD_BITS),
    _ffsl: (a) => lowestSet(BigInt(a(0) >>> 0), WORD_BITS),
    _ffsll: (a) => lowestSet(BigInt.asUintN(WIDE_BITS, i64(a, 0)), WIDE_BITS),
    _fls: (a) => highestSet(BigInt(a(0) >>> 0), WORD_BITS),
    _flsl: (a) => highestSet(BigInt(a(0) >>> 0), WORD_BITS),
    _flsll: (a) => highestSet(BigInt.asUintN(WIDE_BITS, i64(a, 0)), WIDE_BITS),
  };
}

/** strsep and strtok_r, which keep their position in a caller-owned pointer. */
export function tokenImports(cpu: GuestMemory): Record<string, GuestImport> {
  const strings = new GuestStrings(cpu);
  const separate = (cursor: number, delimiters: number): number => {
    const start = read32(cpu, cursor);
    if (!start) return 0;
    const set = strings.members(delimiters, Width.Narrow),
      { n, found } = strings.scan(start, Width.Narrow, set);
    if (found) {
      cpu.write(start + n, Uint8Array.of(0));
      write32(cpu, cursor, start + n + 1);
    } else write32(cpu, cursor, 0);
    return start;
  };
  return {
    _strsep: (a) => separate(a(0), a(Arg.Second)),
    _strtok_r: (a) => {
      const cursor = a(Arg.Third);
      if (a(0)) write32(cpu, cursor, a(0));
      const set = strings.members(a(Arg.Second), Width.Narrow);
      let start = read32(cpu, cursor);
      while (start && set.has(cpu.read(start, 1)[0] ?? 0)) start++;
      if (!start || !(cpu.read(start, 1)[0] ?? 0)) {
        write32(cpu, cursor, 0);
        return 0;
      }
      write32(cpu, cursor, start);
      return separate(cursor, a(Arg.Second));
    },
  };
}
