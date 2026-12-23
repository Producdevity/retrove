import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import { WORD_BYTES } from "../abi/scalars";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import type { GuestImport } from "./guest-imports";

const BYTE_LIMIT = 0x100;
const WIDE_EOF = -1;
const INCOMPLETE = -2;
const FAILURE = -1;
const UNBOUNDED = Number.MAX_SAFE_INTEGER;

interface Converted {
  readonly count: number;
  /** Where conversion stopped, or 0 after the terminating NUL. */
  readonly next: number;
}

function bytesToWide(
  cpu: GuestMemory,
  destination: number,
  start: number,
  bytes: number,
  capacity: number,
): Converted {
  let count = 0;
  for (; count < bytes && (!destination || count < capacity); count++) {
    const byte = cpu.read(start + count, 1)[0] ?? 0;
    if (destination) write32(cpu, destination + count * WORD_BYTES, byte);
    if (!byte) return { count, next: 0 };
  }
  return { count, next: start + count };
}

function wideToBytes(
  cpu: GuestMemory,
  destination: number,
  start: number,
  wides: number,
  capacity: number,
): Converted | undefined {
  let count = 0;
  for (; count < wides && (!destination || count < capacity); count++) {
    const wide = read32(cpu, start + count * WORD_BYTES) | 0;
    if (wide < 0 || wide >= BYTE_LIMIT) return undefined;
    if (destination) cpu.write(destination + count, Uint8Array.of(wide));
    if (!wide) return { count, next: 0 };
  }
  return { count, next: start + count * WORD_BYTES };
}

/** Darwin's C locale ("NONE" encoding): each byte is one wide character with the same value. */
export function multibyteImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
): Record<string, GuestImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return FAILURE;
  };
  const decode = (destination: number, pointer: number, limit: number): number => {
    if (!pointer) return 0;
    if (!limit) return INCOMPLETE;
    const byte = cpu.read(pointer, 1)[0] ?? 0;
    if (destination) write32(cpu, destination, byte);
    return byte ? 1 : 0;
  };
  const encode = (destination: number, wide: number): number => {
    if (!destination) return 1;
    if (wide < 0 || wide >= BYTE_LIMIT) return fail(Errno.IllegalSequence);
    cpu.write(destination, Uint8Array.of(wide));
    return 1;
  };
  const restartable = (destination: number, cursor: number, bytes: number, room: number) => {
    const { count, next } = bytesToWide(cpu, destination, read32(cpu, cursor), bytes, room);
    if (destination) write32(cpu, cursor, next);
    return count;
  };
  const restartableWide = (destination: number, cursor: number, wides: number, room: number) => {
    const result = wideToBytes(cpu, destination, read32(cpu, cursor), wides, room);
    if (!result) return fail(Errno.IllegalSequence);
    if (destination) write32(cpu, cursor, result.next);
    return result.count;
  };
  const complete = (value: number): number => (value === INCOMPLETE ? FAILURE : value);
  const inRange = (value: number): number => (value >= 0 && value < BYTE_LIMIT ? value : WIDE_EOF);
  return {
    _mblen: (a) => complete(decode(0, a(0), a(1))),
    _mbtowc: (a) => complete(decode(a(0), a(1), a(Argument.Third))),
    _mbrlen: (a) => decode(0, a(0), a(1)),
    _mbrtowc: (a) => decode(a(0), a(1), a(Argument.Third)),
    _mbsinit: () => 1,
    _mbstowcs: (a) => bytesToWide(cpu, a(0), a(1), UNBOUNDED, a(Argument.Third)).count,
    _mbsrtowcs: (a) => restartable(a(0), a(1), UNBOUNDED, a(Argument.Third)),
    _mbsnrtowcs: (a) => restartable(a(0), a(1), a(Argument.Third), a(Argument.Fourth)),
    _btowc: (a) => inRange(a(0) | 0),
    _wctob: (a) => inRange(a(0) | 0),
    _wctomb: (a) => (a(0) ? encode(a(0), a(1)) : 0),
    _wcrtomb: (a) => encode(a(0), a(1)),
    _wcsrtombs: (a) => restartableWide(a(0), a(1), UNBOUNDED, a(Argument.Third)),
    _wcsnrtombs: (a) => restartableWide(a(0), a(1), a(Argument.Third), a(Argument.Fourth)),
  };
}
