import { SAVE_CHUNK_BYTES, type Inode } from "./records";
import type { SaveStores } from "./stores";

/** What a transaction does to one file. */
export interface FileChange {
  /** The inode as stored, `null` once deleted, undefined while untouched. */
  node: Inode | null | undefined;
  /** Every earlier block is gone. */
  cleared: boolean;
  /** Blocks by index; undefined where the new contents were not kept. */
  readonly blocks: Map<number, Uint8Array | undefined>;
}
export type SaveChanges = Map<number, FileChange>;

/** The same stores, noting in `changes` what they are told to write. */
export function recordedStores(
  stores: SaveStores,
  changes: SaveChanges,
  keepsBlock: (id: number, index: number) => boolean,
): SaveStores {
  const change = (id: number): FileChange => {
    let entry = changes.get(id);
    if (!entry) changes.set(id, (entry = { node: undefined, cleared: false, blocks: new Map() }));
    return entry;
  };
  const { inodes, chunks } = stores;
  return {
    paths: stores.paths,
    inodes: {
      ...inodes,
      async add(value) {
        const node = { ...value },
          id = await inodes.add(value);
        change(id).node = node;
        return id;
      },
      put(id, value) {
        change(id).node = { ...value };
        return inodes.put(id, value);
      },
      delete(id) {
        change(id).node = null;
        return inodes.delete(id);
      },
    },
    chunks: {
      ...chunks,
      put(key, value) {
        const [id, index] = key;
        change(id).blocks.set(index, keepsBlock(id, index) ? value.slice() : undefined);
        return chunks.put(key, value);
      },
      delete(key) {
        change(key[0]).blocks.set(key[1], undefined);
        return chunks.delete(key);
      },
      deleteInode(id) {
        const entry = change(id);
        entry.cleared = true;
        entry.blocks.clear();
        return chunks.deleteInode(id);
      },
    },
  };
}

export type WriteBytes = (done: number, bytes: Uint8Array) => void;

/** How much of `count` bytes from `offset` lies inside a file. */
export function readable(node: Inode, offset: number, count: number): number {
  return Math.max(0, Math.min((node.size ?? 0) - offset, count));
}
/** Hands out `total` bytes from `offset` block by block; what a block lacks reads as zeros. */
export function deliver(
  block: Uint8Array | undefined,
  index: number,
  { offset, total }: { readonly offset: number; readonly total: number },
  write: WriteBytes,
): void {
  const start = index * SAVE_CHUNK_BYTES,
    from = Math.max(offset, start),
    to = Math.min(offset + total, start + SAVE_CHUNK_BYTES);
  const bytes = block?.subarray(from - start, to - start);
  if (bytes?.length === to - from) return write(from - offset, bytes);
  const whole = new Uint8Array(to - from);
  if (bytes) whole.set(bytes);
  write(from - offset, whole);
}
