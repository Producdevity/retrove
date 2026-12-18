import type { SqliteObjects } from "./connections";
import { encodeUtf16 } from "./utf16";

const UNIT_BYTES = 2;
const WORD = 4;

/** Runs `use` with guest copies of engine C strings (0 stays 0), freeing them afterwards. */
export function withGuestStrings<T>(
  objects: SqliteObjects,
  pointers: readonly number[],
  use: (copies: number[]) => T,
): T {
  const copies = pointers.map((pointer) =>
    pointer ? objects.guestString(objects.engine.cString(pointer)) : 0,
  );
  try {
    return use(copies);
  } finally {
    for (const copy of copies) if (copy) objects.host.free(copy);
  }
}

/** Runs `use` with a guest array of words, freeing it afterwards. */
export function withGuestWords<T>(
  objects: SqliteObjects,
  values: readonly number[],
  use: (pointer: number) => T,
): T {
  const { host } = objects;
  const pointer = host.allocate(Math.max(1, values.length) * WORD);
  values.forEach((value, index) => host.write(pointer + index * WORD, value));
  try {
    return use(pointer);
  } finally {
    host.free(pointer);
  }
}

/** A guest UTF-16 copy of UTF-8 `bytes` with a two-byte terminator, owned by the caller. */
export function guestWideString(objects: SqliteObjects, bytes: Uint8Array): number {
  const wide = encodeUtf16(new TextDecoder().decode(bytes));
  const pointer = objects.host.allocate(wide.length + UNIT_BYTES);
  objects.host.writeBytes(pointer, wide);
  objects.host.writeBytes(pointer + wide.length, new Uint8Array(UNIT_BYTES));
  return pointer;
}
