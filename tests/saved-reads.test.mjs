import { IDBDatabase, IDBFactory } from "fake-indexeddb";
import { afterEach, expect, test } from "vite-plus/test";
import { Gauge, gauges } from "../src/runtime/diagnostics/gauges.ts";
import { SaveDatabase } from "../src/runtime/storage/names.ts";
import { SavesInUse } from "../src/runtime/storage/saves-in-use.ts";
import { SAVE_CHUNK_BYTES as CHUNK } from "../src/runtime/storage/records.ts";
import { Flag, countTransactions, pattern, saveStorage, savedFileHost } from "./saved-file-host.mjs";

const FILE = "/Documents/a", OTHER = "/Documents/b";
const New = Flag.Both | Flag.Create | Flag.Truncate;
const cleanup = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
function host(options) {
  const storage = saveStorage(options), guest = savedFileHost(storage);
  cleanup.push(() => guest.close());
  return Object.assign(guest, { storage });
}
/** A host with one file of `contents`, open twice and wholly in memory. */
async function warm(contents = pattern(CHUNK + 100), options) {
  const guest = host(options);
  const writer = await guest.open(FILE, New), reader = await guest.open(FILE, Flag.Read);
  await guest.write(writer, contents);
  expect(await guest.pread(reader, contents.length, 0)).toEqual(contents);
  expect(guest.pread(reader, contents.length, 0)).toEqual(contents);
  return { guest, writer, reader };
}

test("unpacking a stored archive in tiny reads takes a transaction per block, not per read", async () => {
  const guest = host(), zip = pattern(20 * CHUNK), FILES = 40, READS = 170;
  const input = await guest.open("/Library/Caches/a.zip", New);
  await guest.write(input, zip.subarray(0, 10 * CHUNK));
  await guest.write(input, zip.subarray(10 * CHUNK));
  const archive = await guest.call("_fopen", "/Library/Caches/a.zip", "rb");
  const count = countTransactions();
  try {
    let promises = 0;
    for (let file = 0; file < FILES; file++) {
      const start = file * 30_000;
      let at = start;
      expect(guest.call("_fseek", archive, start, 0, 0)).toBe(0);
      const output = await guest.call("_fopen", "/Library/Caches/f" + file, "wb");
      for (let i = 0; i < READS; i++) {
        const size = i % 20 ? 4 : 512, bytes = guest.fread(archive, size);
        if (bytes instanceof Promise) promises++;
        expect(await bytes).toEqual(zip.slice(at, at + size));
        at += size;
      }
      await guest.call("_fwrite", guest.buffer, 1, 512, output);
      await guest.call("_fclose", output);
    }
    expect(count.readonly).toBeLessThanOrEqual(20);
    expect(promises).toBe(count.readonly);
    expect(count.readwrite).toBe(FILES * 3);
  } finally {
    count.stop();
  }
});

test("a write through another descriptor, a duplicate or pwrite is read at once", async () => {
  const { guest, writer, reader } = await warm();
  await guest.pwrite(writer, [1, 2, 3], CHUNK - 1);
  expect(await guest.pread(reader, 3, CHUNK - 1)).toEqual(Uint8Array.of(1, 2, 3));
  const twin = await guest.call("_dup", writer);
  await guest.seek(twin, 5);
  await guest.write(twin, [9]);
  expect(await guest.pread(reader, 1, 5)).toEqual(Uint8Array.of(9));
  const append = await guest.open(FILE, Flag.Write | Flag.Append);
  await guest.write(append, [7, 8]);
  expect(await guest.size(reader)).toBe(CHUNK + 102);
  expect(await guest.pread(reader, 9, CHUNK + 100)).toEqual(Uint8Array.of(7, 8));
});

test("a read asked for while a write runs waits for it", async () => {
  const { guest, writer, reader } = await warm();
  const written = guest.pwrite(writer, [42], 0, guest.buffer + 500_000);
  const read = guest.pread(reader, 1, 0), size = guest.size(reader);
  expect(read).toBeInstanceOf(Promise);
  expect(await read).toEqual(Uint8Array.of(42));
  await written;
  expect(await size).toBe(CHUNK + 100);
});

test("truncation cuts, and what grows back reads as zeros", async () => {
  const { guest, writer, reader } = await warm();
  await guest.call("_ftruncate", writer, 10, 0);
  expect(await guest.pread(reader, 50, 0)).toEqual(pattern(10));
  await guest.call("_ftruncate", writer, CHUNK + 50, 0);
  expect(await guest.size(reader)).toBe(CHUNK + 50);
  expect(await guest.pread(reader, 5, 9)).toEqual(Uint8Array.of(pattern(10)[9], 0, 0, 0, 0));
  expect(await guest.pread(reader, 100, CHUNK)).toEqual(new Uint8Array(50));
  await guest.open(FILE, New);
  expect(await guest.size(reader)).toBe(0);
  expect(await guest.pread(reader, 5, 0)).toBe(0);
});

test("sparse files read as zeros, and end of file stays exact across chunk borders", async () => {
  const guest = host(), fd = await guest.open(FILE, New);
  await guest.pwrite(fd, [5], 3 * CHUNK);
  for (let pass = 0; pass < 2; pass++) {
    expect(await guest.pread(fd, 2 * CHUNK, CHUNK)).toEqual(new Uint8Array(2 * CHUNK));
    expect(await guest.pread(fd, 10, 3 * CHUNK - 2)).toEqual(Uint8Array.of(0, 0, 5));
    expect(await guest.pread(fd, 10, 3 * CHUNK + 1)).toBe(0);
    expect(await guest.pread(fd, 10, 9 * CHUNK)).toBe(0);
  }
  await guest.pwrite(fd, [6], CHUNK + 1);
  expect(await guest.pread(fd, 3, CHUNK)).toEqual(Uint8Array.of(0, 6, 0));
});

test("rename, unlink while open and copyfile leave each file with its own contents", async () => {
  const { guest, writer, reader } = await warm(pattern(50));
  const other = await guest.open(OTHER, New);
  await guest.write(other, pattern(50, 9));
  expect(await guest.pread(other, 50, 0)).toEqual(pattern(50, 9));
  await guest.call("_rename", OTHER, FILE);
  const renamed = await guest.open(FILE, Flag.Read);
  expect(await guest.pread(renamed, 50, 0)).toEqual(pattern(50, 9));
  expect(await guest.pread(reader, 50, 0)).toEqual(pattern(50));
  await guest.pwrite(writer, [1], 0);
  expect(await guest.pread(reader, 1, 0)).toEqual(Uint8Array.of(1));
  await guest.call("_close", writer);
  await guest.call("_close", reader);
  await guest.call("_copyfile", FILE, OTHER, 0, 8);
  const copy = await guest.open(OTHER, Flag.Read);
  expect(await guest.pread(copy, 60, 0)).toEqual(pattern(50, 9));
  await guest.call("_unlink", FILE);
  expect(await guest.pread(renamed, 50, 0)).toEqual(pattern(50, 9));
  const fresh = await guest.open(FILE, New);
  expect(await guest.pread(fresh, 50, 0)).toBe(0);
});

test("nothing of a failed write stays, neither bytes nor size", async () => {
  const contents = pattern(CHUNK + 100), { guest, writer, reader } = await warm(contents);
  await guest.seek(writer, CHUNK - 4);
  guest.fault.at = guest.buffer + 5;
  expect(await guest.write(writer, new Uint8Array(500).fill(255))).toBe(-1);
  expect(guest.errno()).toBe(5);
  guest.fault.at = undefined;
  expect(await guest.size(reader)).toBe(contents.length);
  expect(await guest.pread(reader, contents.length + 9, 0)).toEqual(contents);
});

test("a full disk still answers ENOSPC, and the file reads as before", async () => {
  const contents = pattern(100), { guest, writer, reader } = await warm(contents);
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = original.apply(this, args), store = tx.objectStore.bind(tx);
    tx.objectStore = (name) => Object.assign(store(name), {
      put() { throw new DOMException("Full", "QuotaExceededError"); },
    });
    return tx;
  };
  try {
    expect(await guest.write(writer, [1, 2, 3])).toBe(-1);
    expect(guest.errno()).toBe(28);
  } finally {
    IDBDatabase.prototype.transaction = original;
  }
  expect(await guest.pread(reader, 200, 0)).toEqual(contents);
});

test("writers beside the file calls are seen too", async () => {
  const { guest, reader } = await warm(pattern(50));
  await guest.storage.run("readwrite", async ({ paths, inodes, chunks }) => {
    const id = (await paths.get("Documents/a")).inode;
    const block = Uint8Array.of(4, 5, 6);
    await chunks.put([id, 0], block);
    block.fill(0); // A writer may use its buffer again.
    await inodes.put(id, { ...(await inodes.get(id)), size: 3 });
  });
  expect(await guest.pread(reader, 50, 0)).toEqual(Uint8Array.of(4, 5, 6));
  expect(await guest.size(reader)).toBe(3);
});

test("cached bytes stay within the budget, are counted, and go away on close", async () => {
  const before = gauges.value(Gauge.FileCacheBytes);
  const guest = savedFileHost(saveStorage({ cacheBytes: 3 * CHUNK }));
  const fd = await guest.open(FILE, New), contents = pattern(8 * CHUNK);
  await guest.write(fd, contents);
  for (let i = 0; i < 8; i++) {
    expect(await guest.pread(fd, 100, i * CHUNK)).toEqual(contents.slice(i * CHUNK, i * CHUNK + 100));
    expect(await guest.pread(fd, 1, 0)).toEqual(contents.slice(0, 1));
    expect(gauges.value(Gauge.FileCacheBytes) - before).toBeLessThanOrEqual(3 * CHUNK);
  }
  const count = countTransactions();
  await guest.pread(fd, 1, 0);
  expect(count.readonly).toBe(0);
  await guest.pread(fd, 1, 3 * CHUNK);
  expect(count.readonly).toBe(1);
  count.stop();
  expect(gauges.value(Gauge.FileCacheBytes) - before).toBe(3 * CHUNK);
  await guest.close();
  expect(gauges.value(Gauge.FileCacheBytes)).toBe(before);
});

test("a second tab reads what the first wrote, and the first what the second wrote", async () => {
  const factory = new IDBFactory(), namespace = crypto.randomUUID();
  const { guest: first, writer, reader } = await warm(pattern(50), { factory, namespace });
  const second = host({ factory, namespace });
  const theirs = await second.open(FILE, Flag.Both);
  expect(await second.pread(theirs, 50, 0)).toEqual(pattern(50));
  await second.pwrite(theirs, [200], 0);
  expect(await first.pread(reader, 1, 0)).toEqual(Uint8Array.of(200));
  await first.pwrite(writer, [201], 1);
  expect(await second.pread(theirs, 2, 0)).toEqual(Uint8Array.of(200, 201));
});

test("a small write to a block in memory leaves it there", async () => {
  const { guest, writer, reader } = await warm();
  const count = countTransactions();
  for (let i = 0; i < 20; i++) {
    await guest.pwrite(writer, [i], CHUNK + i);
    expect(guest.pread(reader, 1, CHUNK + i)).toEqual(Uint8Array.of(i));
  }
  count.stop();
  expect(count).toMatchObject({ readonly: 0, readwrite: 20 });
});

test("without a lock manager nothing is kept in memory", async () => {
  const guest = host({ locks: null }), fd = await guest.open(FILE, New);
  await guest.write(fd, [1]);
  await guest.pread(fd, 1, 0);
  expect(guest.pread(fd, 1, 0)).toBeInstanceOf(Promise);
});

test("line reads answer at once and stop at the line's end", async () => {
  const guest = host(), text = "one\n" + "x".repeat(1500) + "\nend";
  const fd = await guest.open(FILE, New);
  await guest.write(fd, new TextEncoder().encode(text));
  const stream = await guest.call("_fopen", FILE, "r"), at = guest.buffer + 4096;
  await guest.fread(stream, 1);
  guest.call("_rewind", stream);
  const lines = [];
  for (;;) {
    const line = guest.call("_fgets", at, 4096, stream);
    expect(line).not.toBeInstanceOf(Promise);
    if (!line) break;
    lines.push(guest.text(at));
  }
  expect(lines.join("")).toBe(text);
  expect(lines).toHaveLength(3);
  expect(guest.call("_feof", stream)).toBe(1);
});

test("a file whose last block is short, as after restoring a backup, can grow", async () => {
  const guest = host();
  await guest.storage.run("readwrite", async ({ paths, inodes, chunks }) => {
    const inode = await inodes.add({ size: 3, linked: true, refs: 0 });
    await paths.put("Documents/a", { inode });
    await chunks.put([inode, 0], Uint8Array.of(1, 2, 3));
  });
  const fd = await guest.open(FILE, Flag.Both | Flag.Append);
  expect(await guest.write(fd, [4])).toBe(1);
  expect(await guest.pwrite(fd, [6], 5)).toBe(1);
  expect(await guest.pread(fd, 10, 0)).toEqual(Uint8Array.of(1, 2, 3, 4, 0, 6));
});

test("only what a restart repairs may be lost to a power cut", async () => {
  const guest = host(), count = countTransactions();
  const relaxed = async (symbol, ...args) => {
    const before = { ...count }, result = await guest.call(symbol, ...args);
    expect(count.readwrite).toBeGreaterThan(before.readwrite);
    return [result, count.relaxed - before.relaxed];
  };
  try {
    const [created, none] = await relaxed("_open", FILE, New);
    expect(none).toBe(0);
    expect(await relaxed("_write", created, guest.buffer, 9)).toEqual([9, 0]);
    expect(await relaxed("_ftruncate", created, 4, 0)).toEqual([0, 0]);
    const [reader, counted] = await relaxed("_open", FILE, Flag.Both);
    expect(counted).toBe(1);
    expect((await relaxed("_open", FILE, Flag.Write | Flag.Truncate))[1]).toBe(0);
    expect((await relaxed("_open", FILE, Flag.Write | Flag.Create))[1]).toBe(0);
    expect(await relaxed("_rename", FILE, OTHER)).toEqual([0, 0]);
    expect(await relaxed("_unlink", OTHER)).toEqual([0, 0]);
    expect(await relaxed("_close", reader)).toEqual([0, 1]);
  } finally {
    count.stop();
  }
});

/** Another tab that keeps the cache lock and reacts to nothing, until `end`. */
async function frozenTab(namespace) {
  let end, held;
  await new Promise((ready) => {
    held = navigator.locks.request(SaveDatabase.CachePrefix + namespace, () => {
      ready();
      return new Promise((resolve) => (end = resolve));
    });
  });
  return async () => { end(); await held; };
}
/** Whether nothing of a storage is left: only then is this lock free. */
const leaseFree = (namespace) =>
  navigator.locks.request(SaveDatabase.LeasePrefix + namespace, { ifAvailable: true }, (lock) => lock !== null);

test("while a frozen tab keeps the saves, calls fail clearly and write nothing, and later they work", async () => {
  const factory = new IDBFactory(), namespace = crypto.randomUUID();
  const { guest: before } = await warm(pattern(50), { factory, namespace });
  await before.close();
  const end = await frozenTab(namespace);
  const guest = host({ factory, namespace, letGoLimitMs: 30 });
  await expect(guest.openFiles()).rejects.toBeInstanceOf(SavesInUse);
  expect(await leaseFree(namespace)).toBe(true);
  const count = countTransactions();
  await expect(guest.open(FILE, New)).rejects.toBeInstanceOf(SavesInUse);
  await expect(guest.storage.run("readwrite", ({ inodes }) => inodes.keys())).rejects.toBeInstanceOf(SavesInUse);
  count.stop();
  // Recovery, which needs every other tab gone from the saves, is all that ran.
  expect(count.readwrite).toBe(2);
  await end();
  await guest.openFiles();
  const fd = await guest.open(FILE, Flag.Read);
  expect(await guest.pread(fd, 60, 0)).toEqual(pattern(50));
  expect(guest.pread(fd, 60, 0)).toEqual(pattern(50));
});

test("closing ends a wait for a frozen tab at once, and the storage can be opened again", async () => {
  const factory = new IDBFactory(), namespace = crypto.randomUUID(), end = await frozenTab(namespace);
  const guest = host({ factory, namespace, letGoLimitMs: 60_000 });
  const opening = expect(guest.storage.database()).rejects.toThrow("The saves were closed.");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await guest.close();
  await opening;
  expect(await leaseFree(namespace)).toBe(true);
  await end();
  const fd = await guest.open(FILE, New);
  expect(await guest.write(fd, [1])).toBe(1);
});
