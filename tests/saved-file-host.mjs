import { IDBDatabase, IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { fileImports } from "../src/runtime/ios/libc/files/index.ts";
import { SaveStorage } from "../src/runtime/storage/save-storage.ts";

const MEMORY_BYTES = 4 << 20;
const MASK = 0xffffffff;
export const Flag = { Read: 0, Write: 1, Both: 2, Append: 8, Create: 0x200, Truncate: 0x400 };

/** Storage over a private database, caching unless told otherwise. */
export function saveStorage(options = {}) {
  return new SaveStorage(options.namespace ?? crypto.randomUUID(), {
    factory: options.factory ?? new IDBFactory(),
    range: IDBKeyRange,
    locks: options.locks === undefined ? navigator.locks : options.locks,
    cacheBytes: options.cacheBytes,
    letGoLimitMs: options.letGoLimitMs,
  });
}

/** Counts the transactions of every fake database until `stop`. */
export function countTransactions() {
  const original = IDBDatabase.prototype.transaction,
    count = { readonly: 0, readwrite: 0, relaxed: 0, stop: () => (IDBDatabase.prototype.transaction = original) };
  IDBDatabase.prototype.transaction = function (stores, mode, options) {
    count[mode]++;
    if (mode === "readwrite" && options.durability !== "strict") count.relaxed++;
    return original.call(this, stores, mode, options);
  };
  return count;
}

/** Guest file calls over a real SaveStorage, with room for reads across chunks. */
export function savedFileHost(storage, archive) {
  const memory = new Uint8Array(MEMORY_BYTES);
  // Set to an address to make the guest's memory fail there, and so abort a write half way.
  const fault = { at: undefined };
  const cpu = {
    read(p, n) {
      if (fault.at !== undefined && p <= fault.at && fault.at < p + n) throw new Error("Bad guest address");
      return memory.slice(p, p + n);
    },
    write: (p, bytes) => memory.set(bytes, p),
  };
  let end = 1024;
  const heap = {
    zero(n) { const p = end; end += n; if (end > MEMORY_BYTES) throw new Error("Out of guest memory"); return p; },
    alloc: (n) => heap.zero(n),
    free() {},
    string(s) { const bytes = new TextEncoder().encode(s + "\0"), p = heap.zero(bytes.length); memory.set(bytes, p); return p; },
  };
  const names = new Map();
  const name = (s) => names.get(s) ?? (names.set(s, heap.string(s)), names.get(s));
  const buffer = heap.zero(1 << 20), stat = heap.zero(256);
  const files = fileImports(cpu, archive ?? { bundlePath: "Payload/T.app", info: {}, has: () => false, entries: new Map() },
    heap, () => 8, () => {}, storage);
  const call = (symbol, ...args) =>
    files[symbol]((i) => { const a = args[i] ?? 0; return typeof a === "string" ? name(a) : a >>> 0; });
  /** Turns a read's result, there already or not, into the bytes read. */
  const taken = (at, count) => (count > 0 ? memory.slice(at, at + count) : count);
  const read = (symbol, at, ...args) => {
    const result = call(symbol, ...args);
    return result instanceof Promise ? result.then((n) => taken(at, n)) : taken(at, result);
  };
  return {
    call, fault, buffer,
    openFiles: () => files.openFiles(),
    close: () => files.closeFiles(),
    errno: () => new DataView(memory.buffer).getUint32(8, true),
    open: (path, flags) => call("_open", path, flags),
    read: (fd, n, at = buffer) => read("_read", at, fd, at, n),
    pread: (fd, n, offset, at = buffer) => read("_pread", at, fd, at, n, offset & MASK, Math.floor(offset / 2 ** 32)),
    fread: (fp, n, at = buffer) => read("_fread", at, at, 1, n, fp),
    write(fd, bytes, at = buffer) { memory.set(bytes, at); return call("_write", fd, at, bytes.length); },
    pwrite(fd, bytes, offset, at = buffer) {
      memory.set(bytes, at);
      return call("_pwrite", fd, at, bytes.length, offset & MASK, Math.floor(offset / 2 ** 32));
    },
    seek: (fd, offset, whence = 0) => call("_lseek", fd, offset & MASK, offset < 0 ? -1 : 0, whence),
    text: (at) => new TextDecoder().decode(memory.subarray(at, memory.indexOf(0, at))),
    async size(fd) {
      const result = await call("_fstat", fd, stat);
      // st_size, a 64-bit field at offset 60 of Darwin's 32-bit struct stat with 64-bit inodes.
      return result === 0 ? Number(new DataView(memory.buffer).getBigInt64(stat + 60, true)) : result;
    },
  };
}

/** Bytes that differ from place to place, so that a wrong offset shows. */
export const pattern = (length, seed = 1) => Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 8) * 7 + seed) & 255);
