import { readStored } from "../../../storage/save-cache";
import type { SaveStores } from "../../../storage/stores";
import { CHUNK_BYTES, Mode, RANDOM_ACCESS_BYTES } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { entryInode, storedInode } from "./stored";

async function bundleFile(fs: FileSystem, path: string): Promise<Uint8Array> {
  const { ipa } = fs;
  if (!ipa.has(path))
    return fs.bundleIsDir(path) ? raise(Errno.IsDirectory) : fs.missingBundlePath(path);
  const large = (ipa.entries?.get(path)?.size ?? 0) >= RANDOM_ACCESS_BYTES;
  if (!ipa.assetBlob || !large) return ipa.read(path);
  return new Uint8Array(await (await ipa.assetBlob(path)).arrayBuffer());
}

/** Reads a file in one transaction, so that it never mixes two replacements. */
export async function readFile(fs: FileSystem, path: string): Promise<Uint8Array> {
  const { home, bundle } = fs.resolve(path);
  if (bundle !== undefined) return bundleFile(fs, bundle);
  if (!home) raise(Errno.IsDirectory);
  return fs.run("readonly", async (stores) => {
    const entry = (await stores.paths.get(home)) ?? raise(Errno.NoEntry);
    if (entry.dir) raise(Errno.IsDirectory);
    const id = entryInode(entry),
      { permissions = Mode.FileDefault, size = 0 } = await storedInode(stores.inodes, id);
    if (!(permissions & Mode.OwnerRead)) raise(Errno.Access);
    const bytes = new Uint8Array(size);
    await readStored(stores, { id, offset: 0, count: size }, (done, part) => bytes.set(part, done));
    return bytes;
  });
}

async function writableInode(fs: FileSystem, stores: SaveStores, home: string): Promise<number> {
  const { paths, inodes } = stores,
    entry = await paths.get(home);
  if (entry?.dir) raise(Errno.IsDirectory);
  if (entry) {
    const id = entryInode(entry),
      { permissions = Mode.FileDefault } = await storedInode(inodes, id);
    return permissions & Mode.OwnerWrite ? id : raise(Errno.Access);
  }
  await fs.requireParent(paths, home);
  const inode = await inodes.add({ size: 0, refs: 0, linked: true, created: Date.now() });
  await paths.put(home, { inode });
  return inode;
}

/** Gives a file new contents in one transaction, so that a crash leaves the old or the new ones. */
export async function replaceFile(fs: FileSystem, path: string, bytes: Uint8Array): Promise<void> {
  const { home } = fs.resolve(path);
  if (home === undefined) raise(Errno.ReadOnly);
  if (!home) raise(Errno.IsDirectory);
  await fs.run("readwrite", async (stores) => {
    const { inodes, chunks } = stores,
      id = await writableInode(fs, stores, home),
      node = await storedInode(inodes, id);
    await chunks.deleteInode(id);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES)
      await chunks.put([id, offset / CHUNK_BYTES], bytes.slice(offset, offset + CHUNK_BYTES));
    await inodes.put(id, { ...node, size: bytes.length, modified: Date.now() });
  });
}
