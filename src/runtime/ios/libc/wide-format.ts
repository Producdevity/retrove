import { write32, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { formatDarwinWide } from "./format";
import { variadicList } from "./variadic";
import { wideCharacters } from "./format-text";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { formatTime } from "./strftime";

const BYTE_LIMIT = 0x100;
const FAILED = -1;
type Words = (index: number) => number;

/** The single bytes the C locale writes for wide text; undefined when a character has none. */
function localeBytes(text: string): Uint8Array | undefined {
  const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
  for (let index = 0; index < text.length; index++)
    if (text.charCodeAt(index) >= BYTE_LIMIT) return undefined;
  return bytes;
}

/** wprintf's relatives for buffers and streams, and wcsftime. */
export function wideFormatImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc" | "free">,
  errno: ErrnoAddress,
  fwrite: GuestImport,
): Record<string, GuestImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return FAILED;
  };
  const store = (destination: number, bytes: Uint8Array): void => {
    cpu.write(destination, new Uint8Array(Uint32Array.of(...bytes, 0).buffer));
  };
  const buffer = (destination: number, size: number, format: number, words: Words): number => {
    if (!size) return fail(Errno.Invalid);
    const bytes = localeBytes(formatDarwinWide(cpu, format, words));
    if (!bytes) return fail(Errno.IllegalSequence);
    store(destination, bytes.subarray(0, size - 1));
    return bytes.length < size ? bytes.length : fail(Errno.Overflow);
  };
  const stream = async (file: number, format: number, words: Words): Promise<number> => {
    const bytes = localeBytes(formatDarwinWide(cpu, format, words));
    if (!bytes) return fail(Errno.IllegalSequence);
    if (!bytes.length) return 0;
    const source = heap.alloc(bytes.length);
    if (!source) return fail(Errno.NoMemory);
    try {
      cpu.write(source, bytes);
      const argv = [source, 1, bytes.length, file];
      const written = await fwrite((index) => argv[index] ?? 0);
      return written === bytes.length ? bytes.length : FAILED;
    } finally {
      heap.free(source);
    }
  };
  return {
    _swprintf: (a) => buffer(a(0), a(1), a(Argument.Third), (i) => a(Argument.Fourth + i)),
    _vswprintf: (a) => buffer(a(0), a(1), a(Argument.Third), variadicList(cpu, a(Argument.Fourth))),
    _fwprintf: (a) => stream(a(0), a(1), (i) => a(Argument.Third + i)),
    _vfwprintf: (a) => stream(a(0), a(1), variadicList(cpu, a(Argument.Third))),
    _wcsftime: (a) => {
      const text = formatTime(cpu, a(Argument.Fourth), wideCharacters(cpu, a(Argument.Third)));
      const bytes = localeBytes(text);
      if (!bytes || bytes.length >= a(1)) return 0;
      store(a(0), bytes);
      return bytes.length;
    },
  };
}
