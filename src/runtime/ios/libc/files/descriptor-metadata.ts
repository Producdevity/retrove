import type { FileMetadata } from "../../foundation/file-attributes";
import { CHUNK_BYTES } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { storedInode } from "./stored";
import type { OpenFile } from "./types";

/** The saved inode behind a descriptor; bundle files are read-only and devices have none. */
export function savedFile(file: OpenFile): number {
  if (file.bundle !== undefined) raise(Errno.ReadOnly);
  if (file.inode === undefined) raise(Errno.Invalid);
  return file.inode;
}

export async function setDescriptorMetadata(
  fs: FileSystem,
  fd: number,
  update: FileMetadata,
): Promise<number> {
  const id = savedFile(fs.fdFor(fd));
  return fs.run("readwrite", async ({ inodes }) => {
    const node = await storedInode(inodes, id);
    Object.assign(node, update);
    await inodes.put(id, node);
    return 0;
  });
}

/** Sets a saved file's size: shrinking drops the cut chunks and zeroes the tail of the last one. */
export function truncateInode(fs: FileSystem, id: number, length: number): Promise<number> {
  if (!Number.isSafeInteger(length)) raise(Errno.TooBig);
  return fs.run("readwrite", async ({ inodes, chunks }) => {
    const node = await storedInode(inodes, id);
    const size = node.size ?? 0;
    if (length < size) {
      const kept = Math.ceil(length / CHUNK_BYTES);
      for (let index = kept; index <= Math.floor((size - 1) / CHUNK_BYTES); index++)
        await chunks.delete([id, index]);
      const used = length % CHUNK_BYTES;
      const tail = used ? await chunks.get([id, kept - 1]) : undefined;
      if (tail) {
        tail.fill(0, used);
        await chunks.put([id, kept - 1], tail);
      }
    }
    node.size = length;
    node.modified = Date.now();
    await inodes.put(id, node);
    return 0;
  });
}
