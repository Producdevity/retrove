import { move, read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { RuneFlag, runeFlags } from "./rune-locale";
import { GuestStrings, Width } from "./string-units";

const { Wide } = Width;

/** The columns a character of the C locale takes; -1 when it does not print. */
function columns(character: number): number {
  if (!character) return 0;
  return runeFlags(character) & RuneFlag.Print ? 1 : -1;
}

function comparisons(strings: GuestStrings): Record<string, GuestImport> {
  const compare = (a: (index: number) => number, bounded: boolean, fold: boolean) =>
    strings.compare(a(0), a(1), Wide, bounded ? a(Argument.Third) : undefined, fold);
  return {
    _wcsncmp: (a) => compare(a, true, false),
    _wcscasecmp: (a) => compare(a, false, true),
    _wcsncasecmp: (a) => compare(a, true, true),
    _wcscoll: (a) => compare(a, false, false),
    _wcsnlen: (a) => strings.length(a(0), Wide, a(1)),
    _wcsrchr: (a) => strings.findChar(a(0), a(1) | 0, Wide, true),
    _wcscspn: (a) => strings.scan(a(0), Wide, strings.members(a(1), Wide)).n,
    _wcsspn: (a) => {
      const accept = strings.members(a(1), Wide);
      let count = 0;
      for (const character of strings.units(a(0), Wide)) {
        if (!character || !accept.has(character)) break;
        count++;
      }
      return count;
    },
    _wcwidth: (a) => columns(a(0) | 0),
    _wcswidth: (a) => {
      let total = 0;
      for (const character of strings.units(a(0), Wide, a(1))) {
        if (!character) break;
        const width = columns(character);
        if (width < 0) return -1;
        total += width;
      }
      return total;
    },
  };
}

function copies(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc">,
  strings: GuestStrings,
): Record<string, GuestImport> {
  const length = (address: number, limit?: number) => strings.length(address, Wide, limit);
  /** Copies what fits before a terminator and returns the length of the whole source. */
  const bounded = (destination: number, source: number, size: number): number => {
    const total = length(source);
    if (size) {
      const kept = Math.min(total, size - 1);
      move(cpu, destination, source, kept * WORD_BYTES);
      write32(cpu, destination + kept * WORD_BYTES, 0);
    }
    return total;
  };
  return {
    _wcsncat: (a) => strings.copy(a(0), a(1), Wide, a(Argument.Third), true),
    _wcslcpy: (a) => bounded(a(0), a(1), a(Argument.Third)),
    _wcsxfrm: (a) => bounded(a(0), a(1), a(Argument.Third)),
    _wcslcat: (a) => {
      const size = a(Argument.Third),
        used = length(a(0), size);
      if (used === size) return size + length(a(1));
      return used + bounded(a(0) + used * WORD_BYTES, a(1), size - used);
    },
    _wcpcpy: (a) => strings.copy(a(0), a(1), Wide, undefined, false) + length(a(1)) * WORD_BYTES,
    _wcpncpy: (a) => {
      const size = a(Argument.Third);
      return strings.copy(a(0), a(1), Wide, size, false) + length(a(1), size) * WORD_BYTES;
    },
    _wcsdup: (a) => {
      const bytes = (length(a(0)) + 1) * WORD_BYTES,
        copy = heap.alloc(bytes);
      if (copy) move(cpu, copy, a(0), bytes);
      return copy;
    },
    _wcstok: (a) => {
      const cursor = a(Argument.Third),
        delimiters = strings.members(a(1), Wide);
      let start = a(0) || read32(cpu, cursor);
      while (start && delimiters.has(read32(cpu, start) | 0)) start += WORD_BYTES;
      if (!start || !read32(cpu, start)) {
        write32(cpu, cursor, 0);
        return 0;
      }
      const { n, found } = strings.scan(start, Wide, delimiters),
        end = start + n * WORD_BYTES;
      if (found) write32(cpu, end, 0);
      write32(cpu, cursor, found ? end + WORD_BYTES : 0);
      return start;
    },
  };
}

function ranges(cpu: GuestMemory, strings: GuestStrings): Record<string, GuestImport> {
  const copy: GuestImport = (a) => {
    move(cpu, a(0), a(1), a(Argument.Third) * WORD_BYTES);
    return a(0);
  };
  return {
    _wmemcpy: copy,
    _wmemmove: copy,
    _wmemset: (a) => {
      cpu.write(a(0), new Uint8Array(new Uint32Array(a(Argument.Third)).fill(a(1) >>> 0).buffer));
      return a(0);
    },
    _wmemchr: (a) => strings.findChar(a(0), a(1) | 0, Wide, false, a(Argument.Third)),
    _wmemcmp: (a) => {
      const other = strings.units(a(1), Wide, a(Argument.Third));
      for (const left of strings.units(a(0), Wide, a(Argument.Third))) {
        const right = other.next().value ?? 0;
        if (left !== right) return left < right ? -1 : 1;
      }
      return 0;
    },
  };
}

/** The wchar.h string and array functions the shared narrow and wide family does not cover. */
export function wideStringImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc">,
): Record<string, GuestImport> {
  const strings = new GuestStrings(cpu);
  return { ...comparisons(strings), ...copies(cpu, heap, strings), ...ranges(cpu, strings) };
}
