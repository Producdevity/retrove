import { WORD_BYTES } from "../../ios/abi/scalars";
import type { Imports } from "./context-calls";
import type { ProviderObject } from "./quartz-types";

export interface DataSourceHost {
  allocate(size: number): number;
  free(pointer: number): void;
  read(address: number, size: number): Uint8Array;
  readWord(address: number): number;
  add(provider: Omit<ProviderObject, "refs">): number;
  callGuest?: ((target: number, args: number[]) => Promise<number>) | undefined;
}
const Sequential = { Info: 0, Callbacks: 1 } as const;
const SequentialCallback = { GetBytes: 1, Rewind: 3, Release: 4 } as const;
const Direct = { Info: 0, SizeLow: 1, SizeHigh: 2, Callbacks: 3 } as const;
const DirectCallback = { GetPointer: 1, ReleasePointer: 2, GetAt: 3, Release: 4 } as const;
/** Bytes asked of a callback at a time. */
const CHUNK = 0x10000;
/** Providers larger than this are refused: the bytes are read eagerly into memory. */
const MAX_BYTES = 0x10000000;
const WORD_RANGE = 0x100000000;

export const concatenated = (chunks: readonly Uint8Array[]): Uint8Array => {
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
};

/**
 * CGDataProviderCreateSequential and CGDataProviderCreateDirect. Image decoding and the other
 * consumers read provider bytes synchronously, so the callbacks are drained when the provider is
 * created; the release callback still runs when the provider goes away.
 */
export function dataSourceImports(host: DataSourceHost): Imports {
  const callback = (callbacks: number, field: number) =>
    host.readWord(callbacks + field * WORD_BYTES);
  const buffer = <T>(use: (address: number) => Promise<T>): Promise<T | undefined> => {
    const address = host.allocate(CHUNK);
    return address ? use(address).finally(() => host.free(address)) : Promise.resolve(undefined);
  };
  const create = (bytes: Uint8Array, info: number, release: number) =>
    host.add({
      kind: "provider",
      data: 0,
      bytes,
      ...(release ? { release: { callback: release, info } } : {}),
    });
  return {
    _CGDataProviderCreateSequential: async (a) => {
      const callbacks = a(Sequential.Callbacks),
        info = a(Sequential.Info);
      const getBytes = callbacks ? callback(callbacks, SequentialCallback.GetBytes) : 0;
      if (!getBytes || !host.callGuest) return 0;
      const call = host.callGuest;
      const rewind = callback(callbacks, SequentialCallback.Rewind);
      if (rewind) await call(rewind, [info]);
      const chunks = await buffer(async (address) => {
        const parts: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const count = Math.min(CHUNK, (await call(getBytes, [info, address, CHUNK])) >>> 0);
          if (!count) return parts;
          parts.push(host.read(address, count).slice());
          total += count;
          if (total > MAX_BYTES) return undefined;
        }
      });
      return chunks
        ? create(concatenated(chunks), info, callback(callbacks, SequentialCallback.Release))
        : 0;
    },
    _CGDataProviderCreateDirect: async (a) => {
      const callbacks = a(Direct.Callbacks),
        info = a(Direct.Info);
      const size = (a(Direct.SizeLow) >>> 0) + (a(Direct.SizeHigh) >>> 0) * WORD_RANGE;
      if (!callbacks || !host.callGuest || size < 0 || size > MAX_BYTES) return 0;
      const call = host.callGuest;
      const release = callback(callbacks, DirectCallback.Release);
      const pointer = callback(callbacks, DirectCallback.GetPointer);
      const readAt = callback(callbacks, DirectCallback.GetAt);
      if (pointer) {
        const address = await call(pointer, [info]);
        if (!address) return 0;
        const bytes = host.read(address, size).slice();
        const done = callback(callbacks, DirectCallback.ReleasePointer);
        if (done) await call(done, [info, address]);
        return create(bytes, info, release);
      }
      if (!readAt) return 0;
      const bytes = await buffer(async (address) => {
        const out = new Uint8Array(size);
        for (let position = 0; position < size;) {
          const wanted = Math.min(CHUNK, size - position);
          const low = position % WORD_RANGE,
            high = Math.floor(position / WORD_RANGE);
          const got = Math.min(
            wanted,
            (await call(readAt, [info, address, low, high, wanted])) >>> 0,
          );
          if (!got) return undefined;
          out.set(host.read(address, got), position);
          position += got;
        }
        return out;
      });
      return bytes ? create(bytes, info, release) : 0;
    },
  };
}
