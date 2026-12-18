import type { GuestArguments } from "../objc/host";
import type { GuestHeap } from "./guest-imports";

/** The zlib that iOS 7 ships. */
export const ZLIB_VERSION = "1.2.5";
/** zlibCompileFlags: uInt, uLong, voidpf and z_off_t are all 32 bits, two bits each. */
const COMPILE_FLAGS = 0x55;
const Z_NEED_DICT = 2;
/** zlib's z_errmsg, indexed by Z_NEED_DICT minus the code. */
const MESSAGES = [
  "need dictionary",
  "stream end",
  "",
  "file error",
  "stream error",
  "data error",
  "insufficient memory",
  "buffer error",
  "incompatible version",
  "",
] as const;
const BoundShift = { Block: 12, Window: 14, Wide: 25 } as const;
const BOUND_OVERHEAD = 13;

export function compressBound(sourceLength: number): number {
  let bound = sourceLength + BOUND_OVERHEAD;
  for (const shift of Object.values(BoundShift)) bound += sourceLength >>> shift;
  return bound >>> 0;
}

export function zlibInfoImports(
  heap: Pick<GuestHeap, "string">,
): Record<string, (a: GuestArguments) => number> {
  let version = 0;
  const messages = new Map<number, number>();
  return {
    _zlibVersion: () => (version ||= heap.string(ZLIB_VERSION)),
    _zlibCompileFlags: () => COMPILE_FLAGS,
    _compressBound: (a) => compressBound(a(0)),
    _zError: (a) => {
      const index = Z_NEED_DICT - (a(0) | 0);
      const text = MESSAGES[index] ?? "";
      const key = text ? index : -1;
      let pointer = messages.get(key);
      if (pointer === undefined) {
        pointer = heap.string(text);
        messages.set(key, pointer);
      }
      return pointer;
    },
  };
}
