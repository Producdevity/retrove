import type { ToolboxHost } from "./host";

const UTF8 = 0x08000100;
const ARRAY_CALLBACKS = "_kCFTypeArrayCallBacks";
const KEY_CALLBACKS = "_kCFTypeDictionaryKeyCallBacks";
const VALUE_CALLBACKS = "_kCFTypeDictionaryValueCallBacks";
const SINT32 = 3;

/** Runs `use` with a guest copy of `bytes`. */
export async function withBytes<T>(
  { runtime: { cpu, heap } }: ToolboxHost,
  bytes: Uint8Array,
  use: (address: number) => Promise<T>,
): Promise<T> {
  const address = heap.alloc(Math.max(1, bytes.length));
  if (!address) throw new Error("Out of guest memory");
  try {
    cpu.write(address, bytes);
    return await use(address);
  } finally {
    heap.free(address);
  }
}

/** Core Foundation values that the caller owns. */
export const owned = {
  string: (host: ToolboxHost, text: string): Promise<number> =>
    withBytes(host, new TextEncoder().encode(`${text}\0`), (at) =>
      host.call("_CFStringCreateWithCString", 0, at, UTF8),
    ),
  number: (host: ToolboxHost, value: number): Promise<number> =>
    withBytes(host, new Uint8Array(Int32Array.of(value).buffer), (at) =>
      host.call("_CFNumberCreate", 0, SINT32, at),
    ),
  data: (host: ToolboxHost, bytes: Uint8Array): Promise<number> =>
    withBytes(host, bytes, (at) => host.call("_CFDataCreate", 0, at, bytes.length)),
  /** An array that takes over `values`. */
  async array(host: ToolboxHost, values: readonly number[]): Promise<number> {
    const array = await host.call("_CFArrayCreateMutable", 0, 0, host.data(ARRAY_CALLBACKS));
    for (const value of values) {
      await host.call("_CFArrayAppendValue", array, value);
      await host.call("_CFRelease", value);
    }
    return array;
  },
  /** A dictionary that takes over the values of `entries`. */
  async dictionary(
    host: ToolboxHost,
    entries: readonly (readonly [string, number])[],
  ): Promise<number> {
    const dictionary = await host.call(
      "_CFDictionaryCreateMutable",
      0,
      0,
      host.data(KEY_CALLBACKS),
      host.data(VALUE_CALLBACKS),
    );
    for (const [name, value] of entries) {
      const key = await owned.string(host, name);
      await host.call("_CFDictionarySetValue", dictionary, key, value);
      await host.call("_CFRelease", key);
      await host.call("_CFRelease", value);
    }
    return dictionary;
  },
};
