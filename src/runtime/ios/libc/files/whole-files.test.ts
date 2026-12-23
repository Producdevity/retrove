import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { expect, test } from "vite-plus/test";
import { fixture } from "../../../../../tests/files-cases.mjs";
import { SAVE_CHUNK_BYTES } from "../../../storage/records";
import { SaveStorage } from "../../../storage/save-storage";
import type { SaveStores } from "../../../storage/stores";
import { Errno } from "./errno";

const PATH = "/Documents/game.db";
const HOME = "Documents/game.db";

class FailingStorage extends SaveStorage {
  /** Blocks that may still be written. */
  room = Number.POSITIVE_INFINITY;
  override run<T>(
    mode: IDBTransactionMode,
    operation: (stores: SaveStores) => Promise<T>,
    durability?: IDBTransactionDurability,
  ): Promise<T> {
    const limited = (stores: SaveStores): Promise<T> =>
      operation({
        ...stores,
        chunks: {
          ...stores.chunks,
          put: (key, value) => {
            if (this.room-- <= 0) throw new Error("Interrupted");
            return stores.chunks.put(key, value);
          },
        },
      });
    return super.run(mode, limited, durability);
  }
}
function saves() {
  const storage = new FailingStorage("replace", {
    factory: new IDBFactory(),
    range: IDBKeyRange,
    locks: null,
  });
  return { storage, ...fixture("replace", storage) };
}
async function contents(storage: SaveStorage): Promise<Uint8Array> {
  const id = (await storage.run("readonly", ({ paths }) => paths.get(HOME)))?.inode;
  if (id === undefined) throw new Error("The file is missing");
  const size = (await storage.run("readonly", ({ inodes }) => inodes.get(id)))?.size ?? 0,
    bytes = new Uint8Array(size);
  expect(await storage.read(id, 0, size, (done, part) => bytes.set(part, done))).toBe(size);
  return bytes;
}
const filled = (length: number, value: number): Uint8Array => new Uint8Array(length).fill(value);

test("a replaced file holds the new contents only, longer or shorter", async () => {
  const { storage, files } = saves();
  for (const length of [SAVE_CHUNK_BYTES * 2 + 5, 7, 0, SAVE_CHUNK_BYTES]) {
    expect(await files.replaceFile(PATH, filled(length, length % 251))).toBe(0);
    expect(await contents(storage)).toEqual(filled(length, length % 251));
  }
});
test("a replacement that stops part-way leaves the old file whole", async () => {
  const { storage, files } = saves(),
    old = filled(SAVE_CHUNK_BYTES * 3, 1);
  await files.replaceFile(PATH, old);
  for (const room of [0, 1, 3]) {
    storage.room = room;
    expect(await files.replaceFile(PATH, filled(SAVE_CHUNK_BYTES * 4, 2))).toBe(Errno.Io);
    expect(await contents(storage)).toEqual(old);
  }
  storage.room = Number.POSITIVE_INFINITY;
  expect(await files.replaceFile(PATH, filled(9, 2))).toBe(0);
  expect(await contents(storage)).toEqual(filled(9, 2));
});
test("a descriptor that was open sees the replacement, and can write a short last block", async () => {
  const { call, files, heap, cpu, storage } = saves(),
    fd = await call("_open", heap.string(PATH), 0x202),
    buffer = heap.zero(4);
  await files.replaceFile(PATH, Uint8Array.of(1, 2, 3));
  expect(await call("_read", fd, buffer, 4)).toBe(3);
  expect(cpu.read(buffer, 3)).toEqual(Uint8Array.of(1, 2, 3));
  cpu.write(buffer, Uint8Array.of(4));
  expect(await call("_write", fd, buffer, 1)).toBe(1);
  expect(await contents(storage)).toEqual(Uint8Array.of(1, 2, 3, 4));
});
test("a read gives one replacement or the other, never a mix", async () => {
  const { files } = saves(),
    length = SAVE_CHUNK_BYTES * 4;
  await files.replaceFile(PATH, filled(length, 1));
  const reads: Promise<Uint8Array | number>[] = [];
  for (let value = 2; value < 6; value++) {
    reads.push(files.readFile(PATH));
    await Promise.all([files.replaceFile(PATH, filled(length, value)), Promise.resolve()]);
  }
  for (const read of await Promise.all(reads)) {
    if (typeof read === "number") throw new Error(`errno ${read}`);
    expect(read).toEqual(filled(length, read[0] ?? 0));
  }
  expect(await files.readFile(PATH)).toEqual(filled(length, 5));
});
test("a missing file differs from one that cannot be read", async () => {
  const { files, storage, call, heap } = saves();
  expect(await files.readFile(PATH)).toBe(Errno.NoEntry);
  expect(await files.readFile("/Payload/Test.app/game.db")).toBe(Errno.NoEntry);
  expect(await files.readFile("/Documents")).toBe(Errno.IsDirectory);
  await files.replaceFile(PATH, Uint8Array.of(1));
  await call("_chmod", heap.string(PATH), 0o200);
  expect(await files.readFile(PATH)).toBe(Errno.Access);
  storage.run = () => Promise.reject(new Error("The disk does not answer"));
  expect(await files.readFile(PATH)).toBe(Errno.Io);
});
test("what cannot be replaced says why", async () => {
  const { files } = saves(),
    bytes = Uint8Array.of(1);
  for (const [path, errno] of [
    ["/Documents/Missing/game.db", Errno.NoEntry],
    ["/Documents", Errno.IsDirectory],
    ["/Payload/Test.app/game.db", Errno.ReadOnly],
    ["/Documents/../private", Errno.Access],
  ] as const) {
    expect(await files.checkWritable(path)).toBe(errno);
    expect(await files.replaceFile(path, bytes)).toBe(errno);
  }
  expect(await files.checkWritable(PATH)).toBe(0);
  expect(await files.readFile(PATH)).toBe(Errno.NoEntry);
});
