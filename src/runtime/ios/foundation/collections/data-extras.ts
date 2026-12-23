import { byteText } from "../byte-text";
import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument, type GuestArguments } from "../../objc/host";
import { BYTES_PER_WORD, DataField, NOT_FOUND } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { checkedRange } from "./array-queries";
import { decodeBase64, encodeBase64 } from "../data-base64";
import { invokeBlock } from "./members";

const DATA = "NSData";
const MUTABLE_DATA = "NSMutableData";
const PURGEABLE_DATA = "NSPurgeableData";
const DataSearch = { Backwards: 1, Anchored: 2 } as const;
const HASH_MULTIPLIER = 31;
const Search = { Target: 0, Options: 1, Location: 2, Length: 3 } as const;
const BYTES_NO_COPY = { Pointer: 0, Length: 1, Deallocator: 2 } as const;

function indexOfBytes(
  hay: Uint8Array,
  needle: Uint8Array,
  from: number,
  to: number,
  options: number,
): number {
  const last = to - needle.length;
  const matches = (at: number) => needle.every((byte, offset) => hay[at + offset] === byte);
  if (options & DataSearch.Anchored) {
    const at = options & DataSearch.Backwards ? last : from;
    return at >= from && at <= last && matches(at) ? at : NOT_FOUND;
  }
  if (options & DataSearch.Backwards) {
    for (let at = last; at >= from; at--) if (matches(at)) return at;
    return NOT_FOUND;
  }
  for (let at = from; at <= last; at++) if (matches(at)) return at;
  return NOT_FOUND;
}

export function installDataExtras(ctx: FoundationContext): void {
  const { method, read, cpu } = ctx;
  const bytesOf = (self: number): Uint8Array =>
    cpu.read(read(self + DataField.Bytes), read(self + DataField.Length)).slice();
  const makeData = (bytes: Uint8Array, self?: number): number => {
    const pointer = ctx.heap.alloc(Math.max(1, bytes.length));
    try {
      cpu.write(pointer, bytes);
      return ctx.dataFrom(pointer, bytes.length, self);
    } finally {
      ctx.heap.free(pointer);
    }
  };
  const sameBytes = (self: number, other: number): boolean => {
    if (self === other) return true;
    const [a, b] = [bytesOf(self), bytesOf(other)];
    return a.length === b.length && a.every((byte, index) => byte === b[index]);
  };
  method(DATA, false, "description", (self) => ctx.string(byteText(bytesOf(self))));
  method(DATA, false, "isEqualToData:", (self, args) =>
    Number(!!args(0) && sameBytes(self, args(0))),
  );
  method(DATA, false, "isEqual:", (self, args) =>
    Number(!!args(0) && ctx.isKind(args(0), DATA) && sameBytes(self, args(0))),
  );
  method(DATA, false, "hash", (self) =>
    bytesOf(self).reduce((hash, byte) => (Math.imul(hash, HASH_MULTIPLIER) + byte) >>> 0, 0),
  );
  ctx.structureMethod(
    DATA,
    false,
    "rangeOfData:options:range:",
    Object.assign(
      (self: number, args: GuestArguments, destination: number) => {
        const hay = bytesOf(self),
          needle = args(Search.Target) ? bytesOf(args(Search.Target)) : new Uint8Array();
        if (!needle.length) throw new Error("NSInvalidArgumentException: empty data to find");
        const [location, length] = [args(Search.Location), args(Search.Length)];
        checkedRange(hay.length, location, length);
        const at = indexOfBytes(hay, needle, location, location + length, args(Search.Options));
        ctx.write(destination, at);
        ctx.write(destination + BYTES_PER_WORD, at === NOT_FOUND ? 0 : needle.length);
      },
      { stret: true as const },
    ),
  );
  installBase64(ctx, bytesOf, makeData);
  method(DATA, false, "enumerateByteRangesUsingBlock:", async (self, args) => {
    const stop = ctx.heap.zero(BYTES_PER_WORD);
    try {
      await invokeBlock(ctx, args(Argument.First), [
        read(self + DataField.Bytes),
        0,
        read(self + DataField.Length),
        stop,
      ]);
    } finally {
      ctx.heap.free(stop);
    }
  });
  method(DATA, false, "initWithBytesNoCopy:length:deallocator:", async (self, args) => {
    const pointer = args(BYTES_NO_COPY.Pointer),
      length = args(BYTES_NO_COPY.Length);
    if (length && !pointer) throw new GuestRaise(ExceptionName.InvalidArgument, "nil bytes");
    const data = makeData(pointer ? cpu.read(pointer, length).slice() : new Uint8Array(), self);
    if (args(BYTES_NO_COPY.Deallocator))
      await invokeBlock(ctx, args(BYTES_NO_COPY.Deallocator), [pointer, length]);
    return data;
  });
  installMutableExtras(ctx);
}

function installBase64(
  ctx: FoundationContext,
  bytesOf: (self: number) => Uint8Array,
  makeData: (bytes: Uint8Array, self?: number) => number,
): void {
  const { method } = ctx;
  const initializers: [string, boolean][] = [
    ["initWithBase64EncodedString:options:", true],
    ["initWithBase64Encoding:", true],
    ["initWithBase64EncodedData:options:", false],
  ];
  for (const [selector, fromString] of initializers)
    method(DATA, false, selector, (self, args) => {
      const options = selector.endsWith("options:") ? args(Argument.Second) : 0;
      const source = args(0);
      const decoded = source
        ? decodeBase64(
            fromString ? ctx.text(source) : new TextDecoder().decode(bytesOf(source)),
            options,
          )
        : undefined;
      if (!decoded) {
        ctx.destroy(self);
        return 0;
      }
      return makeData(decoded, self);
    });
  method(DATA, false, "base64EncodedStringWithOptions:", (self, args) =>
    ctx.string(encodeBase64(bytesOf(self), args(0))),
  );
  method(DATA, false, "base64Encoding", (self) => ctx.string(encodeBase64(bytesOf(self), 0)));
  method(DATA, false, "base64EncodedDataWithOptions:", (self, args) =>
    ctx.autorelease(
      makeData(
        new TextEncoder().encode(encodeBase64(bytesOf(self), args(0))),
        ctx.alloc(ctx.h.classPointer(DATA)),
      ),
    ),
  );
}

function installMutableExtras(ctx: FoundationContext): void {
  const { method, read } = ctx;
  method(MUTABLE_DATA, false, "resetBytesInRange:", (self, args) => {
    checkedRange(read(self + DataField.Length), args(0), args(1));
    return ctx.send(self, "replaceBytesInRange:withBytes:length:", [args(0), args(1), 0, args(1)]);
  });
  method(MUTABLE_DATA, false, "setData:", (self, args) =>
    ctx.send(self, "replaceBytesInRange:withBytes:length:", [
      0,
      read(self + DataField.Length),
      read(args(0) + DataField.Bytes),
      read(args(0) + DataField.Length),
    ]),
  );
  ctx.hostClass(PURGEABLE_DATA, MUTABLE_DATA, DataField.Length + BYTES_PER_WORD);
  method(PURGEABLE_DATA, false, "beginContentAccess", () => 1);
  method(PURGEABLE_DATA, false, "endContentAccess", () => undefined);
  method(PURGEABLE_DATA, false, "discardContentIfPossible", () => undefined);
  method(PURGEABLE_DATA, false, "isContentDiscarded", () => 0);
}
