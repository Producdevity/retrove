import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { expect, test } from "vite-plus/test";
import { fixture } from "../../../../../tests/files-cases.mjs";
import { SAVE_CHUNK_BYTES } from "../../../storage/records";
import { SaveStorage } from "../../../storage/save-storage";
import type { SaveStores } from "../../../storage/stores";
import { Errno } from "./errno";
import type { FileIdentity } from "./whole-files";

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
type Files = ReturnType<typeof saves>["files"];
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
async function identity(files: Files, path: string, create = false): Promise<FileIdentity> {
  const found = await files.identifyFile(path, create);
  if (typeof found === "number") throw new Error(`errno ${found}`);
  return found;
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
    expect(await files.replaceFile(path, bytes)).toBe(errno);
  }
  expect(await files.readFile(PATH)).toBe(Errno.NoEntry);
});
test("a file is the same under every name it has, and gets a version with new contents", async () => {
  const { files, call, heap } = saves();
  expect(await files.identifyFile(PATH, false)).toBe(Errno.NoEntry);
  const made = await identity(files, PATH, true);
  expect(await files.readFile(PATH)).toEqual(new Uint8Array());
  await call("_rename", heap.string(PATH), heap.string("/Documents/moved.db"));
  for (const path of ["Documents/moved.db", "/Documents/../Documents/./moved.db"])
    expect(await files.identifyFile(path, false)).toEqual({ ...made, path: "/Documents/moved.db" });
  await files.replaceFile("/Documents/moved.db", Uint8Array.of(1));
  const { file, version } = await identity(files, "/Documents/moved.db");
  expect(file).toBe(made.file);
  expect(version).not.toBe(made.version);
  expect((await identity(files, PATH, true)).file).not.toBe(made.file);
});
test("a file is replaced wherever the app's directory is by then", async () => {
  const { files, call, heap } = saves();
  for (const path of [PATH, `${PATH}-wal`]) await files.replaceFile(path, Uint8Array.of(1));
  await call("_chdir", heap.string("/Documents"));
  const { file, path } = await identity(files, "game.db");
  expect(path).toBe(PATH);
  if (typeof file !== "number") throw new Error("The file is not a saved one");
  await call("_chdir", heap.string("/Payload/Test.app"));
  const replaced = await files.replaceFiles([
    { file, path, bytes: Uint8Array.of(2), without: ["-wal"] },
  ]);
  expect(Array.isArray(replaced)).toBe(true);
  expect(await files.readFile(PATH)).toEqual(Uint8Array.of(2));
  expect(await files.readFile(`${PATH}-wal`)).toBe(Errno.NoEntry);
});
test("what cannot be opened says why, and what cannot be written says so", async () => {
  const { files, call, heap } = saves();
  for (const [path, errno] of [
    ["/Documents/Missing/game.db", Errno.NoEntry],
    ["/Documents", Errno.IsDirectory],
    ["/Payload/Test.app", Errno.IsDirectory],
    ["/Payload/Test.app/missing.db", Errno.NoEntry],
  ] as const)
    expect(await files.identifyFile(path, true)).toBe(errno);
  await files.replaceFile(PATH, Uint8Array.of(1));
  await call("_chmod", heap.string(PATH), 0o400);
  expect((await identity(files, PATH)).writable).toBe(false);
  await call("_chmod", heap.string(PATH), 0);
  expect(await files.identifyFile(PATH, true)).toBe(Errno.Access);
});
test("several files and what is beside them change together or not at all", async () => {
  const { files, storage, call, heap } = saves(),
    paths = [PATH, "/Documents/other.db"],
    log = `${PATH}-wal`;
  for (const path of [...paths, log]) await files.replaceFile(path, filled(5, 1));
  const changes = await Promise.all(
    paths.map(async (path) => {
      const { file } = await identity(files, path);
      return {
        file: Number(file),
        path,
        bytes: filled(SAVE_CHUNK_BYTES * 2, 2),
        without: ["-wal"],
      };
    }),
  );
  storage.room = 3;
  expect(await files.replaceFiles(changes)).toBe(Errno.Io);
  for (const path of [...paths, log]) expect(await files.readFile(path)).toEqual(filled(5, 1));
  storage.room = Number.POSITIVE_INFINITY;
  const versions = await files.replaceFiles(changes);
  for (const [index, path] of paths.entries()) {
    expect(await files.readFile(path)).toEqual(filled(SAVE_CHUNK_BYTES * 2, 2));
    expect(versions).toHaveProperty(String(index), (await identity(files, path)).version);
  }
  expect(await files.readFile(log)).toBe(Errno.NoEntry);
  // A file that is gone stays gone, and what now has its name is another one's.
  await call("_unlink", heap.string(PATH));
  for (const path of [PATH, log]) await files.replaceFile(path, filled(5, 3));
  expect(await files.replaceFiles(changes)).toEqual([undefined, expect.any(String)]);
  for (const path of [PATH, log]) expect(await files.readFile(path)).toEqual(filled(5, 3));
});
