import { readCStringBytes } from "../../../memory/guest-memory";
import { DataField } from "../data";
import { CFEncoding, nsEncodingFor } from "../string-encodings";
import { decodeText } from "../text/encoding";
import { composedRange, lineBounds, paragraphBounds, type LineBounds } from "../text/string-lines";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { encoded } from "./encoding";
import { convertedBytes, SUPPORTED_ENCODINGS } from "./string-queries";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Arguments = (index: number) => number;
type Release = (allocator: number, pointer: number) => Promise<void>;
type Functions = Record<string, CoreFoundationFunction>;

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const UTF16_UNIT = 2;
const BYTE_MASK = 0xff;
const BYTE_ORDER_FIRST = 0xff;
const BYTE_ORDER_SECOND = 0xfe;
const BYTE_ORDER_BIG_FIRST = 0xfe;
const BYTE_ORDER_BIG_SECOND = 0xff;
const UTF8_MARK_FIRST = 0xef;
const UTF8_MARK_SECOND = 0xbb;
const UTF8_MARK_THIRD = 0xbf;
const UTF8_MARK = Uint8Array.of(UTF8_MARK_FIRST, UTF8_MARK_SECOND, UTF8_MARK_THIRD);
const BOM_BYTES = 2;
const MAX_PASCAL_LENGTH = 255;
const CUSTOM_ALLOCATOR = "CFCustomAllocator";
const MUTABLE_STRING = "NSMutableString";
const FILE_SYSTEM_PADDING = 1;
const ENCODING_NAMES = new Map<number, string>([
  [CFEncoding.MacRoman, "Western (Mac OS Roman)"],
  [CFEncoding.WindowsLatin1, "Western (Windows Latin 1)"],
  [CFEncoding.ISOLatin1, "Western (ISO Latin 1)"],
  [CFEncoding.ASCII, "Western (ASCII)"],
  [CFEncoding.Unicode, "Unicode (UTF-16)"],
  [CFEncoding.UTF8, "Unicode (UTF-8)"],
  [CFEncoding.UTF16BE, "Unicode (UTF-16BE)"],
  [CFEncoding.UTF16LE, "Unicode (UTF-16LE)"],
]);
const MAC_COMPATIBLE: readonly number[] = [
  CFEncoding.MacRoman,
  CFEncoding.WindowsLatin1,
  CFEncoding.ISOLatin1,
  CFEncoding.ASCII,
];

/** The text of an encoded buffer; an external representation may start with a byte order mark. */
function decodedBytes(bytes: Uint8Array, encoding: number, external: boolean): string | null {
  let body = bytes;
  let native = nsEncodingFor(encoding);
  if (external && encoding === CFEncoding.Unicode && bytes.length >= BOM_BYTES) {
    const [first, second] = bytes;
    if (first === BYTE_ORDER_FIRST && second === BYTE_ORDER_SECOND)
      body = bytes.subarray(BOM_BYTES);
    else if (first === BYTE_ORDER_BIG_FIRST && second === BYTE_ORDER_BIG_SECOND) {
      body = bytes.subarray(BOM_BYTES);
      native = nsEncodingFor(CFEncoding.UTF16BE);
    }
  }
  if (external && encoding === CFEncoding.UTF8 && UTF8_MARK.every((byte, i) => bytes[i] === byte))
    body = bytes.subarray(UTF8_MARK.length);
  return decodeText(body, native);
}

function bounds(host: CoreFoundationHost): Functions {
  const report =
    (measure: (value: string, location: number, length: number) => LineBounds) =>
    (a: Arguments): void => {
      const found = measure(host.text(a(Argument.First)), a(Argument.Second), a(Argument.Third));
      for (const [slot, value] of [
        [Argument.Fourth, found.start],
        [Argument.Fifth, found.end],
        [Argument.Sixth, found.contentsEnd],
      ] as const)
        if (a(slot)) host.write(a(slot), value);
    };
  return {
    _CFStringGetLineBounds: report(lineBounds),
    _CFStringGetParagraphBounds: report(paragraphBounds),
    _CFStringGetRangeOfComposedCharactersAtIndex: (a) => {
      const value = host.text(a(Argument.Second)),
        index = a(Argument.Third);
      if (index >= value.length) throw new Error("CFIndex outside string");
      const found = composedRange(value, index, 0);
      host.write(a(Argument.First), found.location);
      host.write(a(Argument.First) + WORD, found.length);
      return a(Argument.First);
    },
  };
}

function encodings(host: CoreFoundationHost): Functions {
  const names = new Map<number, number>();
  let list = 0;
  return {
    _CFStringGetSmallestEncoding: (a) =>
      encoded(host.text(a(Argument.First)), CFEncoding.MacRoman)
        ? CFEncoding.MacRoman
        : CFEncoding.Unicode,
    _CFStringGetMostCompatibleMacStringEncoding: (a) =>
      MAC_COMPATIBLE.includes(a(Argument.First)) ? CFEncoding.MacRoman : CFEncoding.Invalid,
    _CFStringGetNameOfEncoding: (a) => {
      const name = ENCODING_NAMES.get(a(Argument.First));
      if (!name) return 0;
      const known = names.get(a(Argument.First)) ?? host.makeString(name);
      names.set(a(Argument.First), known);
      return known;
    },
    _CFStringGetListOfAvailableEncodings: () => {
      if (list) return list;
      list = host.zero((SUPPORTED_ENCODINGS.length + 1) * WORD);
      SUPPORTED_ENCODINGS.forEach((encoding, index) => host.write(list + index * WORD, encoding));
      host.write(list + SUPPORTED_ENCODINGS.length * WORD, CFEncoding.Invalid);
      return list;
    },
  };
}

function fileSystem(host: CoreFoundationHost): Functions {
  const tools = bridge(host);
  return {
    _CFStringGetFileSystemRepresentation: async (a) =>
      Number(
        await host.send(a(Argument.First), "getFileSystemRepresentation:maxLength:", [
          a(Argument.Second),
          a(Argument.Third),
        ]),
      ),
    _CFStringGetMaximumSizeOfFileSystemRepresentation: async (a) =>
      Number(
        await host.send(a(Argument.First), "maximumLengthOfBytesUsingEncoding:", [
          nsEncodingFor(CFEncoding.UTF8),
        ]),
      ) + FILE_SYSTEM_PADDING,
    _CFStringCreateWithFileSystemRepresentation: (a) => {
      if (allocatorDenied(host, a(Argument.First)) || !a(Argument.Second)) return 0;
      const value = decodeText(
        readCStringBytes(host.cpu, a(Argument.Second)),
        nsEncodingFor(CFEncoding.UTF8),
      );
      return value === null ? 0 : host.makeString(value);
    },
    _CFStringCreateExternalRepresentation: async (a) => {
      if (allocatorDenied(host, a(Argument.First))) return 0;
      const value = host.text(a(Argument.Second));
      const result = convertedBytes(
        value,
        a(Argument.Third),
        a(Argument.Fourth) & BYTE_MASK,
        true,
        undefined,
      );
      if (result.units < value.length) return 0;
      return dataFrom(host, tools.cls("NSData"), result.bytes);
    },
    _CFStringCreateFromExternalRepresentation: (a) => {
      if (allocatorDenied(host, a(Argument.First)) || !a(Argument.Second)) return 0;
      const data = a(Argument.Second);
      const bytes = host.cpu.read(
        host.read(data + DataField.Bytes),
        host.read(data + DataField.Length),
      );
      const value = decodedBytes(bytes, a(Argument.Third), true);
      return value === null ? 0 : host.makeString(value);
    },
  };
}

async function dataFrom(
  host: CoreFoundationHost,
  dataClass: number,
  bytes: Uint8Array,
): Promise<number> {
  const buffer = host.heap.alloc(Math.max(1, bytes.length));
  try {
    host.cpu.write(buffer, bytes);
    const data = await host.send(dataClass, "dataWithBytes:length:", [buffer, bytes.length]);
    return typeof data === "number" && data ? host.retain(data) : 0;
  } finally {
    host.heap.free(buffer);
  }
}

/** The text a Pascal string holds: a length byte followed by that many encoded bytes. */
function pascalText(host: CoreFoundationHost, pointer: number, encoding: number): string | null {
  const [length = 0] = host.cpu.read(pointer, 1);
  return decodedBytes(host.cpu.read(pointer + 1, length), encoding, false);
}

function pascal(host: CoreFoundationHost): Functions {
  return {
    _CFStringCreateWithPascalString: (a) => {
      if (allocatorDenied(host, a(Argument.First)) || !a(Argument.Second)) return 0;
      const value = pascalText(host, a(Argument.Second), a(Argument.Third));
      return value === null ? 0 : host.makeString(value);
    },
    _CFStringGetPascalString: (a) => {
      const bytes = encoded(host.text(a(Argument.First)), a(Argument.Fourth));
      const capacity = a(Argument.Third) | 0;
      if (!bytes || bytes.length > MAX_PASCAL_LENGTH || bytes.length + 1 > capacity) return 0;
      host.cpu.write(a(Argument.Second), Uint8Array.of(bytes.length, ...bytes));
      return 1;
    },
    // Strings are not stored as Pascal text, so there is never an internal pointer to give out.
    _CFStringGetPascalStringPtr: () => 0,
    _CFStringAppendPascalString: async (a) => {
      const value = pascalText(host, a(Argument.Second), a(Argument.Third));
      if (value === null || !host.isKind(a(Argument.First), MUTABLE_STRING)) return;
      host.makeString(host.text(a(Argument.First)) + value, a(Argument.First));
    },
  };
}

/** Where a NoCopy string's source buffer goes: its deallocator takes it, unless that is kCFAllocatorNull. */
function noCopy(host: CoreFoundationHost, release: Release): Functions {
  const relinquish = async (deallocator: number, pointer: number): Promise<void> => {
    if (!pointer || allocatorDenied(host, deallocator)) return;
    if (!host.isKind(deallocator, CUSTOM_ALLOCATOR) && host.heap.size(pointer) === undefined)
      return;
    await release(deallocator, pointer);
  };
  const creator =
    (
      source: (a: Arguments) => { value: string | null; buffer: number },
      deallocator: number,
    ): CoreFoundationFunction =>
    async (a) => {
      if (allocatorDenied(host, a(Argument.First))) return 0;
      const { value, buffer } = source(a);
      const result = value === null ? 0 : host.makeString(value);
      await relinquish(a(deallocator), buffer);
      return result;
    };
  return {
    _CFStringCreateWithBytesNoCopy: creator(
      (a) => ({
        buffer: a(Argument.Second),
        value: decodedBytes(
          host.cpu.read(a(Argument.Second), a(Argument.Third)),
          a(Argument.Fourth),
          Boolean(a(Argument.Fifth) & BYTE_MASK),
        ),
      }),
      Argument.Sixth,
    ),
    _CFStringCreateWithCStringNoCopy: creator(
      (a) => ({
        buffer: a(Argument.Second),
        value: decodedBytes(
          readCStringBytes(host.cpu, a(Argument.Second)),
          a(Argument.Third),
          false,
        ),
      }),
      Argument.Fourth,
    ),
    _CFStringCreateWithCharactersNoCopy: creator(
      (a) => ({
        buffer: a(Argument.Second),
        value: decodedBytes(
          host.cpu.read(a(Argument.Second), a(Argument.Third) * UTF16_UNIT),
          CFEncoding.UTF16LE,
          false,
        ),
      }),
      Argument.Fourth,
    ),
    _CFStringCreateWithPascalStringNoCopy: creator(
      (a) => ({
        buffer: a(Argument.Second),
        value: pascalText(host, a(Argument.Second), a(Argument.Third)),
      }),
      Argument.Fourth,
    ),
  };
}

/** CFString line and paragraph bounds, encodings, file system and external forms, Pascal strings and NoCopy creation. */
export function stringExtraFunctions(host: CoreFoundationHost, release: Release): Functions {
  return {
    ...bounds(host),
    ...encodings(host),
    ...fileSystem(host),
    ...pascal(host),
    ...noCopy(host, release),
  };
}
