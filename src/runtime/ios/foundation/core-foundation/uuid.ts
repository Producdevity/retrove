import { allocatorDenied } from "./allocator";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

const HEX = 16;
const BYTE_DIGITS = 2;
const UUID_BYTES = 16;
const UUID_OFFSET = 4;
const UUID_VERSION_MASK = 0x0f;
const UUID_VERSION_4 = 0x40;
const UUID_VARIANT_MASK = 0x3f;
const UUID_VARIANT = 0x80;
const UUID_VERSION_BYTE = 6;
const UUID_VARIANT_BYTE = 8;
const TIME_LOW_DIGITS = 8;
const GROUP_DIGITS = 4;
const GROUPS = 3;
const WORD_BYTES = 4;
const BYTE_MASK = 0xff;
const BYTE_BITS = 8;
const UUID_HEX_DIGITS = UUID_BYTES * BYTE_DIGITS;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const UUID_PLAIN = /^[0-9a-f]{32}$/iu;
const UUID_WORDS = UUID_BYTES / WORD_BYTES;

function formatted(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(HEX).padStart(BYTE_DIGITS, "0"))
    .join("")
    .toUpperCase();
  const groups = [hex.slice(0, TIME_LOW_DIGITS)];
  let at = TIME_LOW_DIGITS;
  for (let i = 0; i < GROUPS; i++, at += GROUP_DIGITS)
    groups.push(hex.slice(at, at + GROUP_DIGITS));
  groups.push(hex.slice(at));
  return groups.join("-");
}

function parsed(text: string): Uint8Array | undefined {
  const trimmed = text.trim();
  if (!UUID_TEXT.test(trimmed) && !UUID_PLAIN.test(trimmed)) return undefined;
  const hex = trimmed.replaceAll("-", "");
  if (hex.length !== UUID_HEX_DIGITS) return undefined;
  return Uint8Array.from({ length: UUID_BYTES }, (_, i) =>
    Number.parseInt(hex.slice(i * BYTE_DIGITS, (i + 1) * BYTE_DIGITS), HEX),
  );
}

/** The 16 bytes a CFUUIDBytes passed by value occupies in argument words starting at `first`. */
function bytesFromWords(a: (index: number) => number, first: number): Uint8Array {
  const bytes = new Uint8Array(UUID_BYTES);
  for (let word = 0; word < UUID_WORDS; word++)
    for (let byte = 0; byte < WORD_BYTES; byte++)
      bytes[word * WORD_BYTES + byte] = (a(first + word) >>> (byte * BYTE_BITS)) & BYTE_MASK;
  return bytes;
}

/** The text of a CFUUID. */
export function uuidText(host: Pick<CoreFoundationHost, "cpu">, pointer: number): string {
  return formatted(host.cpu.read(pointer + UUID_OFFSET, UUID_BYTES));
}

export function uuidFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const { cpu, makeString } = host;
  const create = (bytes: Uint8Array): number => {
    const pointer = host.alloc(classPointer(host, "CFUUID"));
    cpu.write(pointer + UUID_OFFSET, bytes);
    return pointer;
  };
  const bytesOf = (pointer: number): Uint8Array => cpu.read(pointer + UUID_OFFSET, UUID_BYTES);
  const constants = new Map<string, number>();
  const methods: Readonly<
    Record<string, (self: number, args: (index: number) => number) => number>
  > = {
    "isEqual:": (self, args) =>
      Number(
        host.isKind(args(0), "CFUUID") && formatted(bytesOf(self)) === formatted(bytesOf(args(0))),
      ),
    hash: (self) => bytesOf(self).reduce((hash, byte) => (hash * HEX + byte) | 0, 0),
    description: (self) => makeString(formatted(bytesOf(self))),
  };
  for (const [selector, implementation] of Object.entries(methods))
    host.method("CFUUID", false, selector, implementation);
  return {
    _CFUUIDCreate: (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const bytes = crypto.getRandomValues(new Uint8Array(UUID_BYTES));
      bytes[UUID_VERSION_BYTE] =
        ((bytes[UUID_VERSION_BYTE] ?? 0) & UUID_VERSION_MASK) | UUID_VERSION_4;
      bytes[UUID_VARIANT_BYTE] =
        ((bytes[UUID_VARIANT_BYTE] ?? 0) & UUID_VARIANT_MASK) | UUID_VARIANT;
      return create(bytes);
    },
    _CFUUIDCreateString: (a) =>
      allocatorDenied(host, a(0)) || !a(1) ? 0 : makeString(formatted(bytesOf(a(1)))),
    _CFUUIDCreateFromString: (a) => {
      const bytes = a(Argument.Second) ? parsed(host.text(a(Argument.Second))) : undefined;
      return allocatorDenied(host, a(0)) || !bytes ? 0 : create(bytes);
    },
    _CFUUIDCreateFromUUIDBytes: (a) =>
      allocatorDenied(host, a(0)) ? 0 : create(bytesFromWords(a, Argument.Second)),
    _CFUUIDCreateWithBytes: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : create(
            Uint8Array.from({ length: UUID_BYTES }, (_, i) => a(Argument.Second + i) & BYTE_MASK),
          ),
    _CFUUIDGetConstantUUIDWithBytes: (a) => {
      const bytes = Uint8Array.from(
        { length: UUID_BYTES },
        (_, i) => a(Argument.Second + i) & BYTE_MASK,
      );
      const key = formatted(bytes);
      const known = constants.get(key) ?? create(bytes);
      constants.set(key, known);
      return known;
    },
    _CFUUIDGetUUIDBytes: (a) => {
      if (a(Argument.Second)) cpu.write(a(0), bytesOf(a(Argument.Second)));
    },
  };
}
