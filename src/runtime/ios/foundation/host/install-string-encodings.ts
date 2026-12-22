import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument } from "../../objc/host";
import { validRange } from "../text/string-lines";
import {
  BLOCK_INVOKE_OFFSET,
  BYTES_PER_WORD,
  UTF16_FAMILY_START,
  UTF16_UNIT_BYTES,
} from "./constants";
import { DEFAULT_C_STRING_ENCODING } from "../c-strings";
import { cfEncodingFor } from "../string-encodings";
import { encodeText, encodeUnmarked, StringEncoding } from "../text/encoding";
import { charsetFor } from "../text/legacy-encodings";
import type { FoundationContext } from "./types";

const STRING = "NSString";
const REPLACEMENT_CHARACTER = "?";
const EncodingConversion = { AllowLossy: 1, ExternalRepresentation: 2 } as const;
const BOM_HIGH = 0xff;
const BOM_LOW = 0xfe;
const BYTE_ORDER_MARK = Uint8Array.of(BOM_HIGH, BOM_LOW);
const UTF8_MAX_BYTES_PER_UNIT = 3;
const UTF32_UNIT_BYTES = 4;
const UTF32_ENCODINGS: readonly number[] = [
  StringEncoding.UTF32,
  StringEncoding.UTF32BE,
  StringEncoding.UTF32LE,
];
const CString = { Location: 2, Length: 3, Remaining: 4 } as const;
const GetBytes = {
  Buffer: 0,
  MaxLength: 1,
  Used: 2,
  Encoding: 3,
  Options: 4,
  Location: 5,
  Length: 6,
  Remaining: 7,
} as const;

/** The bytes of one unit of `encoding`, which is also the size of its terminator. */
function unitBytes(encoding: number): number {
  if (UTF32_ENCODINGS.includes(encoding)) return UTF32_UNIT_BYTES;
  return encoding === StringEncoding.UTF16 || encoding >= UTF16_FAMILY_START ? UTF16_UNIT_BYTES : 1;
}
interface Conversion {
  readonly bytes: Uint8Array;
  readonly units: number;
  readonly complete: boolean;
}
/** Converts as many whole characters of `value` as fit in `limit` bytes. */
function convert(
  value: string,
  encoding: number,
  limit: number,
  lossy: boolean,
): Conversion | null {
  const chunks: Uint8Array[] = [];
  let used = 0,
    units = 0;
  for (const character of value) {
    const bytes =
      encodeUnmarked(character, encoding) ??
      (lossy ? encodeUnmarked(REPLACEMENT_CHARACTER, encoding) : null);
    if (!bytes) return null;
    if (used + bytes.length > limit) return { bytes: joined(chunks, used), units, complete: false };
    chunks.push(bytes);
    used += bytes.length;
    units += character.length;
  }
  return { bytes: joined(chunks, used), units, complete: true };
}
function joined(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const result = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    result.set(chunk, at);
    at += chunk.length;
  }
  return result;
}
function maximumBytes(length: number, encoding: number): number {
  if (encoding === StringEncoding.UTF8) return length * UTF8_MAX_BYTES_PER_UNIT;
  if (encoding === StringEncoding.UTF16) return (length + 1) * UTF16_UNIT_BYTES;
  if (encodeText("", encoding) === null) return 0;
  const charset = charsetFor(cfEncodingFor(encoding));
  return length * (charset?.longest ?? unitBytes(encoding));
}

function installQueries(ctx: FoundationContext): void {
  const { method, text, cpu } = ctx;
  const encoded = (self: number, encoding: number) => encodeUnmarked(text(self), encoding);
  method(STRING, false, "cStringUsingEncoding:", async (self, args) => {
    const encoding = args(0);
    if (encoding === StringEncoding.UTF8) return ctx.utf8(self);
    const bytes = encoded(self, encoding);
    if (!bytes) return 0;
    if (encoding === StringEncoding.ASCII) return ctx.utf8(self);
    const buffer = await ctx.send(ctx.names.get("NSMutableData") ?? 0, "dataWithLength:", [
      bytes.length + unitBytes(encoding),
    ]);
    const pointer = Number(await ctx.send(Number(buffer), "mutableBytes"));
    cpu.write(pointer, bytes);
    return pointer;
  });
  method(STRING, false, "getCString:maxLength:encoding:", (self, args) => {
    const bytes = encoded(self, args(Argument.Third));
    const terminator = unitBytes(args(Argument.Third));
    if (!args(0) || !bytes || bytes.length + terminator > args(1)) return 0;
    cpu.write(args(0), bytes);
    cpu.write(args(0) + bytes.length, new Uint8Array(terminator));
    return 1;
  });
  method(STRING, false, "getCString:maxLength:range:remainingRange:", (self, args) => {
    const value = text(self);
    const [location, length, remaining] = [
      args(CString.Location),
      args(CString.Length),
      args(CString.Remaining),
    ];
    validRange(value, location, length);
    const limit = Math.max(0, args(1) - 1);
    const converted = convert(
      value.slice(location, location + length),
      DEFAULT_C_STRING_ENCODING,
      limit,
      false,
    );
    if (!converted) return 0;
    if (args(0) && args(1) > 0) {
      cpu.write(args(0), converted.bytes);
      cpu.write(args(0) + converted.bytes.length, new Uint8Array(1));
    }
    if (remaining) {
      ctx.write(remaining, location + converted.units);
      ctx.write(remaining + BYTES_PER_WORD, length - converted.units);
    }
    return 1;
  });
  method(
    STRING,
    false,
    "lengthOfBytesUsingEncoding:",
    (self, args) => encoded(self, args(0))?.length ?? 0,
  );
  method(STRING, false, "maximumLengthOfBytesUsingEncoding:", (self, args) =>
    maximumBytes(text(self).length, args(0)),
  );
  method(STRING, false, "canBeConvertedToEncoding:", (self, args) =>
    Number(!!encoded(self, args(0))),
  );
}
/** The older calls, which use the default C string encoding. */
function installDefaultCStrings(ctx: FoundationContext): void {
  const { method, text, cpu } = ctx;
  method(STRING, false, "fastestEncoding", () => StringEncoding.UTF16);
  method(STRING, false, "smallestEncoding", (self) =>
    encodeText(text(self), StringEncoding.ASCII) ? StringEncoding.ASCII : StringEncoding.UTF16,
  );
  method(STRING, false, "lossyCString", (self) => ctx.utf8(self));
  method(STRING, false, "cStringLength", (self) => new TextEncoder().encode(text(self)).length);
  for (const selector of ["getCString:", "getCString:maxLength:"])
    method(STRING, false, selector, (self, args) => {
      const bytes = new TextEncoder().encode(text(self));
      const limit = selector === "getCString:" ? bytes.length + 1 : args(1);
      if (bytes.length + 1 > limit)
        throw new GuestRaise(ExceptionName.CharacterConversion, "buffer too small");
      cpu.write(args(0), bytes);
      cpu.write(args(0) + bytes.length, new Uint8Array(1));
    });
  method(STRING, false, "getFileSystemRepresentation:maxLength:", (self, args) => {
    const bytes = new TextEncoder().encode(text(self));
    if (!args(0) || bytes.length + 1 > args(1)) return 0;
    cpu.write(args(0), bytes);
    cpu.write(args(0) + bytes.length, new Uint8Array(1));
    return 1;
  });
}

function installGetBytes(ctx: FoundationContext): void {
  const { method, text, cpu, write } = ctx;
  const selector = "getBytes:maxLength:usedLength:encoding:options:range:remainingRange:";
  method(STRING, false, selector, (self, args) => {
    const value = text(self),
      options = args(GetBytes.Options),
      encoding = args(GetBytes.Encoding);
    const location = args(GetBytes.Location),
      length = args(GetBytes.Length);
    validRange(value, location, length);
    const mark =
      options & EncodingConversion.ExternalRepresentation && encoding === StringEncoding.UTF16;
    const prefix = mark ? BYTE_ORDER_MARK : new Uint8Array();
    const converted = convert(
      value.slice(location, location + length),
      encoding,
      Math.max(0, args(GetBytes.MaxLength) - prefix.length),
      Boolean(options & EncodingConversion.AllowLossy),
    );
    if (args(GetBytes.Used))
      write(args(GetBytes.Used), converted ? converted.bytes.length + prefix.length : 0);
    if (!converted) return 0;
    if (args(GetBytes.Buffer))
      cpu.write(args(GetBytes.Buffer), new Uint8Array([...prefix, ...converted.bytes]));
    if (args(GetBytes.Remaining)) {
      write(args(GetBytes.Remaining), location + converted.units);
      write(args(GetBytes.Remaining) + BYTES_PER_WORD, length - converted.units);
    }
    return Number(converted.complete);
  });
}

/** The NoCopy initializers copy the buffer, then give it back the way the caller asked. */
function installNoCopyInitializers(ctx: FoundationContext): void {
  const { method, send } = ctx;
  method(STRING, false, "initWithCString:length:", (self, args) =>
    send(self, "initWithBytes:length:encoding:", [args(0), args(1), StringEncoding.UTF8]),
  );
  method(STRING, false, "initWithCStringNoCopy:length:freeWhenDone:", async (self, args) => {
    const result = await send(self, "initWithCString:length:", [args(0), args(1)]);
    if (args(Argument.Third) && args(0)) ctx.heap.free(args(0));
    return result;
  });
  method(STRING, false, "initWithCharactersNoCopy:length:freeWhenDone:", async (self, args) => {
    const result = await send(self, "initWithCharacters:length:", [args(0), args(1)]);
    if (args(Argument.Third) && args(0)) ctx.heap.free(args(0));
    return result;
  });
  const deallocate = (block: number, pointer: number, length: number) =>
    block
      ? ctx.callBlock(ctx.read(block + BLOCK_INVOKE_OFFSET), [block, pointer, length])
      : undefined;
  method(STRING, false, "initWithCharactersNoCopy:length:deallocator:", async (self, args) => {
    const result = await send(self, "initWithCharacters:length:", [args(0), args(1)]);
    await deallocate(args(Argument.Third), args(0), args(1));
    return result;
  });
  method(STRING, false, "initWithBytesNoCopy:length:encoding:deallocator:", async (self, args) => {
    const result = await send(self, "initWithBytes:length:encoding:", [
      args(0),
      args(1),
      args(Argument.Third),
    ]);
    await deallocate(args(Argument.Fourth), args(0), args(1));
    return result;
  });
}

export function installStringEncodings(ctx: FoundationContext): void {
  installQueries(ctx);
  installDefaultCStrings(ctx);
  installGetBytes(ctx);
  installNoCopyInitializers(ctx);
}
