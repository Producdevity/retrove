import { SAVE_CHUNK_BYTES, type Inode } from "./records";
import {
  deliver,
  readable,
  recordedStores,
  type SaveChanges,
  type WriteBytes,
} from "./save-changes";
import type { SaveStores } from "./stores";

/** 4 MiB: 64 whole blocks, enough for a few files read at once. */
const BUDGET_BYTES = 4_194_304;
/** Bounds what the byte budget does not see: inodes, and the holes of sparse files. */
const MAX_ENTRIES = 1024;
/** Reads this long go past the cache, so that they do not evict everything else. */
const DIRECT_BYTES = 262_144;
const HOLE = new Uint8Array(0);

/** A read of one file that is under way; stale once a write to that file commits meanwhile. */
interface Load {
  readonly id: number;
  stale: boolean;
}
type RunReadonly = <T>(operation: (stores: SaveStores) => Promise<T>) => Promise<T>;

/**
 * The committed state of recently used saved files. It changes only when a transaction commits,
 * all at once, so it always equals the database after some number of commits.
 */
export class SaveCache {
  readonly #nodes = new Map<number, Inode>();
  /** Least recently used first. */
  readonly #blocks = new Map<string, { readonly id: number; readonly bytes: Uint8Array }>();
  readonly #loads = new Set<Load>();
  #bytes = 0;
  #closed = false;
  constructor(
    private readonly track: (delta: number) => void,
    private readonly budget = BUDGET_BYTES,
  ) {}
  get bytes(): number {
    return this.#bytes;
  }
  node(id: number): Readonly<Inode> | undefined {
    return this.#nodes.get(id);
  }
  /** Answers a read when everything it needs is here; returns the bytes read. */
  serve(id: number, offset: number, count: number, write: WriteBytes): number | undefined {
    const node = this.#nodes.get(id);
    if (!node) return undefined;
    const total = readable(node, offset, count);
    if (!total) return 0;
    const first = Math.floor(offset / SAVE_CHUNK_BYTES),
      last = Math.floor((offset + total - 1) / SAVE_CHUNK_BYTES);
    for (let index = first; index <= last; index++)
      if (!this.#blocks.has(blockKey(id, index))) return undefined;
    for (let index = first; index <= last; index++)
      deliver(this.#take(blockKey(id, index)), index, { offset, total }, write);
    return total;
  }
  /** Reads from the database in one transaction and keeps the blocks it touched. */
  async load(
    run: RunReadonly,
    id: number,
    offset: number,
    count: number,
    write: WriteBytes,
  ): Promise<number> {
    const load: Load = { id, stale: false },
      found = new Map<number, Uint8Array>(),
      keep = count < DIRECT_BYTES;
    this.#loads.add(load);
    try {
      const { node, total } = await run((stores) =>
        readStored(stores, { id, offset, count }, write, (index, bytes) => {
          if (keep) found.set(index, bytes ?? HOLE);
        }),
      );
      if (load.stale || this.#closed) return total;
      this.#storeNode(id, node);
      for (const [index, bytes] of found) this.#storeBlock(id, index, bytes);
      return total;
    } finally {
      this.#loads.delete(load);
    }
  }
  record(stores: SaveStores, changes: SaveChanges): SaveStores {
    return recordedStores(stores, changes, (id, index) => this.#blocks.has(blockKey(id, index)));
  }
  /** Takes over what a transaction committed. */
  commit(changes: SaveChanges): void {
    if (this.#closed) return;
    this.#outdate(changes);
    for (const [id, { node, cleared, blocks }] of changes) {
      if (cleared || node === null) this.#dropBlocks(id);
      if (node === null) this.#nodes.delete(id);
      else if (node) this.#storeNode(id, node);
      for (const [index, bytes] of blocks) {
        const known = this.#drop(blockKey(id, index));
        if (known && bytes) this.#storeBlock(id, index, bytes);
      }
    }
  }
  /** After a failed transaction: nothing it wrote is here, but only the database is sure. */
  forget(changes: SaveChanges): void {
    this.#outdate(changes);
    for (const id of changes.keys()) {
      this.#nodes.delete(id);
      this.#dropBlocks(id);
    }
  }
  close(): void {
    this.#closed = true;
    this.#nodes.clear();
    this.#blocks.clear();
    this.track(-this.#bytes);
    this.#bytes = 0;
  }
  #outdate(changes: SaveChanges): void {
    for (const load of this.#loads) if (changes.has(load.id)) load.stale = true;
  }
  #take(key: string): Uint8Array | undefined {
    const block = this.#blocks.get(key);
    if (!block) return undefined;
    this.#blocks.delete(key);
    this.#blocks.set(key, block);
    return block.bytes;
  }
  #storeNode(id: number, node: Inode): void {
    this.#nodes.delete(id);
    this.#nodes.set(id, node);
    for (const oldest of this.#nodes.keys()) {
      if (this.#nodes.size <= MAX_ENTRIES) break;
      this.#nodes.delete(oldest);
    }
  }
  #storeBlock(id: number, index: number, block: Uint8Array): void {
    const key = blockKey(id, index),
      bytes = block.byteLength === block.buffer.byteLength ? block : block.slice();
    this.#drop(key);
    this.#blocks.set(key, { id, bytes });
    this.#count(bytes.byteLength);
    for (const oldest of this.#blocks.keys()) {
      if (this.#bytes <= this.budget && this.#blocks.size <= MAX_ENTRIES) break;
      this.#drop(oldest);
    }
  }
  #dropBlocks(id: number): void {
    for (const [key, block] of this.#blocks) if (block.id === id) this.#drop(key);
  }
  #drop(key: string): boolean {
    const block = this.#blocks.get(key);
    if (!block) return false;
    this.#blocks.delete(key);
    this.#count(-block.bytes.byteLength);
    return true;
  }
  #count(delta: number): void {
    this.#bytes += delta;
    this.track(delta);
  }
}
function blockKey(id: number, index: number): string {
  return `${id}:${index}`;
}

/** One read straight from the stores; `seen` gets each block it passes. */
export async function readStored(
  { inodes, chunks }: SaveStores,
  { id, offset, count }: { readonly id: number; readonly offset: number; readonly count: number },
  write: WriteBytes,
  seen: (index: number, block: Uint8Array | undefined) => void = () => undefined,
): Promise<{ readonly node: Inode; readonly total: number }> {
  const node = await inodes.get(id);
  if (!node) throw new Error("Guest inode is missing.");
  const total = readable(node, offset, count);
  if (!total) return { node, total };
  for (
    let index = Math.floor(offset / SAVE_CHUNK_BYTES);
    index * SAVE_CHUNK_BYTES < offset + total;
    index++
  ) {
    const block = await chunks.get([id, index]);
    deliver(block, index, { offset, total }, write);
    seen(index, block);
  }
  return { node, total };
}
