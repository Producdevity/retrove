import { write32, type GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { asciiBytes } from "./byte-string";
import { formatDarwin } from "./format";
import { wide } from "./format-text";
import { UINT32_MAX, type GuestHeap } from "./guest-imports";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { variadicList, type VariadicWords as Words } from "./variadic";
import { wideFormatImports } from "./wide-format";

const STDOUT = 1;
const ELEMENT_BYTES = 1;
const Slot = { Third: 2, Fixed: 3, Plain: 2, Checked: 4, CheckedLimit: 5 } as const;

/** The sprintf family: pure functions of guest memory and their arguments. */
export function bufferImports(cpu: GuestMemory) {
  const buffer = (
    pointer: number,
    size: number,
    template: number,
    words: Words,
    checked = false,
  ): number => {
    const value = formatDarwin(cpu, template, words);
    if (checked && value.length + 1 > size)
      throw new Error("Guest __sprintf_chk destination is too small");
    if (size) {
      const bytes = asciiBytes(value, Math.min(value.length + 1, size));
      bytes[bytes.length - 1] = 0;
      cpu.write(pointer, bytes);
    }
    return value.length;
  };
  const list = (ap: number): Words => variadicList(cpu, ap);
  return {
    _snprintf: (a: GuestArguments) => buffer(a(0), a(1), a(Slot.Third), (i) => a(Slot.Fixed + i)),
    _vsnprintf: (a: GuestArguments) => buffer(a(0), a(1), a(Slot.Third), list(a(Slot.Fixed))),
    _sprintf: (a: GuestArguments) => buffer(a(0), UINT32_MAX, a(1), (i) => a(Slot.Plain + i)),
    ___sprintf_chk: (a: GuestArguments) =>
      buffer(a(0), a(Slot.Third), a(Slot.Fixed), (i) => a(Slot.Checked + i), true),
    ___snprintf_chk: (a: GuestArguments) =>
      buffer(
        a(0),
        Math.min(a(1), a(Slot.Fixed)),
        a(Slot.Checked),
        (i) => a(Slot.CheckedLimit + i),
        a(Slot.Fixed) < a(1),
      ),
    ___vsnprintf_chk: (a: GuestArguments) =>
      buffer(
        a(0),
        Math.min(a(1), a(Slot.Fixed)),
        a(Slot.Checked),
        list(a(Slot.CheckedLimit)),
        a(Slot.Fixed) < a(1),
      ),
    ___vsprintf_chk: (a: GuestArguments) =>
      buffer(a(0), a(Slot.Third), a(Slot.Fixed), list(a(Slot.Checked)), true),
    _vsprintf: (a: GuestArguments) => buffer(a(0), UINT32_MAX, a(1), list(a(Slot.Third))),
  };
}

/** asprintf and vasprintf, whose result the guest frees. */
function allocatingImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc">,
  errno: ErrnoAddress,
): Record<string, (a: GuestArguments) => number> {
  const store = (output: number, template: number, words: Words): number => {
    const value = formatDarwin(cpu, template, words),
      pointer = heap.alloc(value.length + 1);
    write32(cpu, output, pointer);
    if (!pointer) {
      write32(cpu, errno(), Errno.NoMemory);
      return -1;
    }
    cpu.write(pointer, asciiBytes(value, value.length + 1));
    return value.length;
  };
  return {
    _asprintf: (a) => store(a(0), a(1), (i) => a(Slot.Plain + i)),
    _vasprintf: (a) => store(a(0), a(1), variadicList(cpu, a(Slot.Plain))),
  };
}

interface FormatFiles {
  writeBytes: (fd: number, bytes: Uint8Array) => Promise<number>;
  _fwrite: (a: GuestArguments) => number | Promise<number>;
}

export function formatImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc" | "free">,
  errno: ErrnoAddress,
  files: FormatFiles,
  _log?: (message: string) => void,
) {
  const format = (template: number, words: Words) => formatDarwin(cpu, template, words);
  const descriptorWrite = async (fd: number, template: number, words: Words): Promise<number> => {
    const bytes = asciiBytes(format(template, words));
    return (await files.writeBytes(fd, bytes)) === bytes.length ? bytes.length : -1;
  };
  const streamWrite = async (stream: number, text: string): Promise<number> => {
    if (!text.length) return 0;
    const ptr = heap.alloc(text.length);
    if (!ptr) {
      write32(cpu, errno(), Errno.NoMemory);
      return -1;
    }
    try {
      cpu.write(ptr, asciiBytes(text));
      const argv = [ptr, ELEMENT_BYTES, text.length, stream];
      return (await files._fwrite((i) => argv[i] ?? 0)) === text.length ? text.length : -1;
    } finally {
      heap.free(ptr);
    }
  };
  const wideOutput = async (template: number, words: Words): Promise<number> => {
    const fmt = wide(cpu, template),
      ptr = heap.alloc(fmt.length + 1);
    if (!ptr) {
      write32(cpu, errno(), Errno.NoMemory);
      return -1;
    }
    try {
      cpu.write(ptr, asciiBytes(fmt, fmt.length + 1));
      const str = new TextDecoder().decode(asciiBytes(format(ptr, words)));
      const bytes = new TextEncoder().encode(str);
      return (await files.writeBytes(STDOUT, bytes)) === bytes.length ? Array.from(str).length : -1;
    } finally {
      heap.free(ptr);
    }
  };
  return {
    ...bufferImports(cpu),
    ...allocatingImports(cpu, heap, errno),
    ...wideFormatImports(cpu, heap, errno, (a) => files._fwrite(a)),
    _printf: (a: GuestArguments) =>
      files.writeBytes(STDOUT, asciiBytes(format(a(0), (i) => a(1 + i)))),
    _wprintf: (a: GuestArguments) => wideOutput(a(0), (i) => a(1 + i)),
    _vwprintf: (a: GuestArguments) => wideOutput(a(0), variadicList(cpu, a(1))),
    _dprintf: (a: GuestArguments) => descriptorWrite(a(0), a(1), (i) => a(Slot.Plain + i)),
    _vdprintf: (a: GuestArguments) => descriptorWrite(a(0), a(1), variadicList(cpu, a(Slot.Plain))),
    _fprintf: (a: GuestArguments) =>
      streamWrite(
        a(0),
        format(a(1), (i) => a(Slot.Plain + i)),
      ),
    _vfprintf: (a: GuestArguments) =>
      streamWrite(a(0), format(a(1), variadicList(cpu, a(Slot.Plain)))),
    _vprintf: async (a: GuestArguments) =>
      files.writeBytes(STDOUT, asciiBytes(format(a(0), variadicList(cpu, a(1))))),
  };
}
