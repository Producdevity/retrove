import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge, type Bridge } from "./bridge";
import { numberType } from "./number-value";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const NUMBER = "NSNumber";
const MUTABLE_DATA = "NSMutableData";
const ERROR = "NSError";
const DICTIONARY = "NSDictionary";
type Arguments = (index: number) => number;
type Storage = readonly [selector: string, bytes: number];
/** The NSNumber factory and byte size for each CFNumberType, 1 through 16. */
const Size = { Byte: 1, Short: 2, Word: 4, Long: 8 } as const;
const NUMBER_STORAGE: Readonly<Record<number, Storage>> = {
  1: ["numberWithChar:", Size.Byte],
  2: ["numberWithShort:", Size.Short],
  3: ["numberWithInt:", Size.Word],
  4: ["numberWithLongLong:", Size.Long],
  5: ["numberWithFloat:", Size.Word],
  6: ["numberWithDouble:", Size.Long],
  7: ["numberWithChar:", Size.Byte],
  8: ["numberWithShort:", Size.Short],
  9: ["numberWithInt:", Size.Word],
  10: ["numberWithInt:", Size.Word],
  11: ["numberWithLongLong:", Size.Long],
  12: ["numberWithFloat:", Size.Word],
  13: ["numberWithDouble:", Size.Long],
  14: ["numberWithInteger:", Size.Word],
  15: ["numberWithInteger:", Size.Word],
  16: ["numberWithFloat:", Size.Word],
};
const NumberType = { Float32: 5, Float64: 6, Float: 12, Double: 13, CGFloat: 16 } as const;
const FLOAT_TYPES: readonly number[] = Object.values(NumberType);
const SIGN_BIT = 0x80;
const BYTE_FILL = 0xff;

/** The words a stored number takes as a host method argument, sign-extended below one word. */
function numberWords(bytes: Uint8Array): number[] {
  const padded = new Uint8Array(Math.max(bytes.length, WORD_BYTES));
  padded.set(bytes);
  if (bytes.length < WORD_BYTES && (bytes[bytes.length - 1] ?? 0) & SIGN_BIT)
    padded.fill(BYTE_FILL, bytes.length);
  const view = new DataView(padded.buffer);
  return Array.from({ length: padded.length / WORD_BYTES }, (_, i) =>
    view.getUint32(i * WORD_BYTES, true),
  );
}

function numberFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { send } = host;
  const type = numberType(host);
  const sizeOf = (kind: number): number => NUMBER_STORAGE[kind]?.[1] ?? 0;
  return {
    _CFNumberCreate: async (a) => {
      const storage = NUMBER_STORAGE[a(Argument.Second)];
      if (!storage || !a(Argument.Third) || allocatorDenied(host, a(0))) return 0;
      const bytes = host.cpu.read(a(Argument.Third), storage[1]);
      return tools.owned(await send(tools.cls(NUMBER), storage[0], numberWords(bytes)));
    },
    _CFNumberCompare: (a) => send(a(0), "compare:", [a(1)]),
    _CFNumberGetByteSize: async (a) => sizeOf(Number(await type(a))),
    _CFNumberIsFloatType: (a) => Number(FLOAT_TYPES.includes(a(0))),
    _CFBooleanGetValue: (a) => Number(host.foundation.unbox(a(0)) === true),
  };
}

function dataFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { send } = host;
  const edit =
    (selector: string, build: (a: Arguments) => number[]): CoreFoundationFunction =>
    async (a) => {
      await send(a(0), selector, build(a));
    };
  return {
    _CFDataCreateCopy: (a) => (allocatorDenied(host, a(0)) ? 0 : send(a(Argument.Second), "copy")),
    _CFDataCreateMutable: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      return tools.pointer(await send(host.alloc(tools.cls(MUTABLE_DATA)), "init"));
    },
    _CFDataCreateMutableCopy: (a) =>
      allocatorDenied(host, a(0)) ? 0 : send(a(Argument.Third), "mutableCopy"),
    _CFDataAppendBytes: edit("appendBytes:length:", (a) => [a(1), a(Argument.Third)]),
    _CFDataSetLength: edit("setLength:", (a) => [a(1)]),
    _CFDataIncreaseLength: edit("increaseLengthBy:", (a) => [a(1)]),
    _CFDataDeleteBytes: edit("replaceBytesInRange:withBytes:length:", (a) => [
      a(1),
      a(Argument.Third),
      0,
      0,
    ]),
    _CFDataReplaceBytes: edit("replaceBytesInRange:withBytes:length:", (a) => [
      a(1),
      a(Argument.Third),
      a(Argument.Fourth),
      a(Argument.Fifth),
    ]),
    _CFDataGetMutableBytePtr: (a) => send(a(0), "mutableBytes"),
  };
}

function errorFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { send } = host;
  const copyOf =
    (selector: string): CoreFoundationFunction =>
    (a) =>
      tools.copy(a(0), selector);
  return {
    _CFErrorCreate: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : tools.copy(tools.cls(ERROR), "errorWithDomain:code:userInfo:", [
            a(1),
            a(Argument.Third),
            a(Argument.Fourth),
          ]),
    _CFErrorCreateWithUserInfoKeysAndValues: async (a) => {
      const count = a(Argument.Sixth);
      const info = count
        ? tools.pointer(
            await send(tools.cls(DICTIONARY), "dictionaryWithObjects:forKeys:count:", [
              a(Argument.Fifth),
              a(Argument.Fourth),
              count,
            ]),
          )
        : 0;
      return tools.copy(tools.cls(ERROR), "errorWithDomain:code:userInfo:", [
        a(1),
        a(Argument.Third),
        info,
      ]);
    },
    _CFErrorGetDomain: (a) => send(a(0), "domain"),
    _CFErrorGetCode: (a) => send(a(0), "code"),
    _CFErrorCopyUserInfo: copyOf("userInfo"),
    _CFErrorCopyDescription: copyOf("localizedDescription"),
    _CFErrorCopyFailureReason: copyOf("localizedFailureReason"),
    _CFErrorCopyRecoverySuggestion: copyOf("localizedRecoverySuggestion"),
  };
}

export function valueFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  return {
    ...numberFunctions(host, tools),
    ...dataFunctions(host, tools),
    ...errorFunctions(host, tools),
  };
}
