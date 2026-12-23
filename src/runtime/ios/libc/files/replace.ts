import type { SaveStores } from "../../../storage/stores";
import { CHUNK_BYTES, Mode } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { entryInode, storedInode } from "./stored";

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
