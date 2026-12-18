import { readCStringBytes, type GuestMemory, type Heap } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import { Errno } from "./bsd-errno";
import type { GuestImport } from "./guest-imports";
import { SIGNALS } from "./libc-data";
import { ERROR_COUNT, errorText, unknownErrorText } from "./system/errno-text";

const FileType = {
  Mask: 0o170000,
  Fifo: 0o010000,
  Character: 0o020000,
  Directory: 0o040000,
  Block: 0o060000,
  Regular: 0o100000,
  Link: 0o120000,
  Socket: 0o140000,
} as const;
const TYPE_SYMBOLS: ReadonlyMap<number, string> = new Map([
  [FileType.Fifo, "p"],
  [FileType.Character, "c"],
  [FileType.Directory, "d"],
  [FileType.Block, "b"],
  [FileType.Regular, "-"],
  [FileType.Link, "l"],
  [FileType.Socket, "s"],
]);
const UNKNOWN_TYPE = "?";
const SetUser = 0o4000;
const SetGroup = 0o2000;
const Sticky = 0o1000;
const PERMISSION_CLASSES = 3;
const PERMISSION_BITS = 3;
const Permission = { Read: 4, Write: 2, Execute: 1 } as const;
const SPECIAL_BITS = [SetUser, SetGroup, Sticky] as const;
const SPECIAL_SYMBOLS = [
  ["s", "S"],
  ["s", "S"],
  ["t", "T"],
] as const;

/** strmode text: file type, then rwx for user, group and other, with setuid, setgid and sticky folded in. */
export function modeText(mode: number): string {
  let text = TYPE_SYMBOLS.get(mode & FileType.Mask) ?? UNKNOWN_TYPE;
  for (let group = 0; group < PERMISSION_CLASSES; group++) {
    const shift = (PERMISSION_CLASSES - 1 - group) * PERMISSION_BITS;
    const bits = (mode >> shift) & (Permission.Read | Permission.Write | Permission.Execute);
    const executable = (bits & Permission.Execute) !== 0;
    const [set, unset] = SPECIAL_SYMBOLS[group] ?? ["", ""];
    const special = (mode & (SPECIAL_BITS[group] ?? 0)) !== 0 ? (executable ? set : unset) : "";
    text += bits & Permission.Read ? "r" : "-";
    text += bits & Permission.Write ? "w" : "-";
    text += special || (executable ? "x" : "-");
  }
  return `${text} `;
}

function writeTruncated(
  cpu: GuestMemory,
  destination: number,
  capacity: number,
  bytes: Uint8Array,
): boolean {
  if (!capacity) return !bytes.length;
  const kept = Math.min(bytes.length, capacity - 1);
  cpu.write(destination, Uint8Array.of(...bytes.subarray(0, kept), 0));
  return kept === bytes.length;
}

/** strerror_r, strsignal, strmode and strxfrm (the C locale collates bytewise). */
export function textImports(
  cpu: GuestMemory,
  heap: Pick<Heap, "string">,
): Record<string, GuestImport> {
  const signals = new Map<number, number>();
  const encoder = new TextEncoder();
  return {
    _strerror_r: (a) => {
      const code = a(0) | 0,
        known = code >= 0 && code < ERROR_COUNT;
      const text = known ? errorText(code) : unknownErrorText(code);
      const complete = writeTruncated(cpu, a(1), a(Argument.Third), encoder.encode(text));
      if (!known) return Errno.Invalid;
      return complete ? 0 : Errno.OutOfRange;
    },
    _strsignal: (a) => {
      const signal = a(0) | 0;
      if (!signals.has(signal)) {
        const known = SIGNALS[signal];
        const text = signal > 0 && known ? known[1] : `Unknown signal: ${signal}`;
        signals.set(signal, heap.string(text));
      }
      return signals.get(signal) ?? 0;
    },
    _strmode: (a) => {
      cpu.write(a(1), encoder.encode(`${modeText(a(0))}\0`));
    },
    _strxfrm: (a) => {
      const source = readCStringBytes(cpu, a(1));
      if (a(Argument.Third)) writeTruncated(cpu, a(0), a(Argument.Third), source);
      return source.length;
    },
  };
}
