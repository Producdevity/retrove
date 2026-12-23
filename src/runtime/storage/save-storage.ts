import { SaveDatabase } from "./names";
import { requestResult, transaction, type TransactionOptions } from "../../storage/database";
import { pageWrites } from "../../storage/page-writes";
import { Gauge, gauges } from "../diagnostics/gauges";
import { CacheRight } from "./cache-right";
import { homeDirectories, SaveStore, type Inode } from "./records";
import { readStored, SaveCache } from "./save-cache";
import type { SaveChanges, WriteBytes } from "./save-changes";
import { saveStores, type SaveStores } from "./stores";
interface Environment {
  readonly factory: IDBFactory;
  readonly locks: LockManager | null;
  readonly range: Pick<typeof IDBKeyRange, "bound">;
  readonly cacheBytes?: number;
  readonly letGoLimitMs?: number;
}
export class SaveStorage {
  private connection: Promise<IDBDatabase> | undefined;
  private right: CacheRight | null = null;
  /** Gives back the locks of the latest connection. */
  private leave: (() => Promise<void>) | undefined;
  /** Present only while no other tab can write to these saves. */
  private cache: SaveCache | undefined;
  /** Writes asked for and not yet committed; settled even when they fail. */
  private readonly writes = new Set<Promise<void>>();
  /**
   * A game stops as its page goes away, but parts of it may run on if the page comes back. Having
   * seen writes fail, they must not change the saves any more.
   */
  private readonly visit = pageWrites.visit;
  constructor(
    readonly namespace: string,
    private readonly suppliedEnvironment?: Environment,
  ) {}
  private get environment(): Environment {
    return (
      this.suppliedEnvironment ?? {
        factory: indexedDB,
        locks: globalThis.navigator?.locks ?? null,
        range: IDBKeyRange,
      }
    );
  }
  async database(): Promise<IDBDatabase> {
    return (this.connection ??= this.open());
  }
  private open(): Promise<IDBDatabase> {
    const { factory, locks, letGoLimitMs } = this.environment;
    const open = factory.open(SaveDatabase.Prefix + this.namespace, SaveDatabase.Version);
    open.onupgradeneeded = () => {
      const paths = open.result.createObjectStore(SaveStore.Paths);
      open.result.createObjectStore(SaveStore.Inodes, { autoIncrement: true });
      open.result.createObjectStore(SaveStore.Chunks);
      for (const path of homeDirectories) paths.add({ dir: true }, path);
    };
    const right =
      locks && new CacheRight(locks, this.namespace, () => this.dropCache(), letGoLimitMs);
    this.right = right;
    const connection = requestResult(open)
      .then((db) => this.enter(db, right))
      .catch((error: unknown) => {
        if (this.connection === connection) this.connection = undefined;
        throw error;
      });
    return connection;
  }
  /** Takes the locks that the saves need; without them the database is closed again. */
  private async enter(db: IDBDatabase, right: CacheRight | null): Promise<IDBDatabase> {
    let releaseLease: (() => Promise<void>) | undefined;
    const leave = async (): Promise<void> => {
      await right?.release();
      await releaseLease?.();
    };
    this.leave = leave;
    db.onversionchange = () => {
      db.close();
      this.dropCache();
      void leave();
      this.connection = undefined;
    };
    db.onclose = () => this.dropCache();
    try {
      releaseLease = await this.acquireLease(db);
      await right?.acquire();
      if (right?.sole)
        this.cache = new SaveCache(
          (delta) => gauges.add(Gauge.FileCacheBytes, delta),
          this.environment.cacheBytes,
        );
      return db;
    } catch (error) {
      db.close();
      await leave();
      throw error;
    }
  }
  private async acquireLease(db: IDBDatabase): Promise<(() => Promise<void>) | undefined> {
    const manager = this.environment.locks;
    if (!manager) return undefined;
    const name = SaveDatabase.LeasePrefix + this.namespace;
    await manager.request(name, { ifAvailable: true }, async (exclusive) => {
      if (exclusive) await this.transact(db, "readwrite", recover);
    });
    return new Promise((ready, failed) => {
      const lease = manager.request(name, { mode: "shared" }, () => {
        let release = (): void => undefined;
        const released = new Promise<void>((resolve) => {
          release = resolve;
        });
        ready(async () => {
          release();
          await lease.catch(() => undefined);
        });
        return released;
      });
      lease.catch(failed);
    });
  }
  private dropCache(): void {
    this.cache?.close();
    this.cache = undefined;
  }
  private transact<T>(
    db: IDBDatabase,
    mode: IDBTransactionMode,
    operation: (stores: SaveStores) => Promise<T>,
    options?: TransactionOptions,
  ): Promise<T> {
    return transaction(
      db,
      Object.values(SaveStore),
      mode,
      (tx) => operation(saveStores(tx, this.environment.range)),
      { ...options, visit: this.visit },
    );
  }
  /**
   * `durability` may be relaxed only for what recovery repairs after a crash: reference counts, and
   * the removal of files that no path leads to.
   */
  async run<T>(
    mode: IDBTransactionMode,
    operation: (stores: SaveStores) => Promise<T>,
    durability: IDBTransactionDurability = "strict",
  ): Promise<T> {
    if (mode === "readwrite") return this.write(operation, durability);
    return this.transact(await this.database(), mode, operation);
  }
  private async write<T>(
    operation: (stores: SaveStores) => Promise<T>,
    durability: IDBTransactionDurability,
  ): Promise<T> {
    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.writes.add(finished);
    try {
      const db = await this.database(),
        cache = this.cache,
        changes: SaveChanges = new Map();
      if (!cache) return await this.transact(db, "readwrite", operation, { durability });
      return await this.transact(
        db,
        "readwrite",
        (stores) => operation(cache.record(stores, changes)),
        {
          durability,
          ended: (committed) => (committed ? cache.commit(changes) : cache.forget(changes)),
        },
      );
    } finally {
      this.writes.delete(finished);
      finish();
    }
  }
  /** A file's inode, if it is in memory and no write is under way. */
  node(id: number): Readonly<Inode> | undefined {
    return this.writes.size ? undefined : this.cache?.node(id);
  }
  /**
   * Reads a file; the result is the number of bytes inside it. Answers at once from memory when it
   * can. A read asked for after a write waits for that write, as transactions do.
   */
  read(id: number, offset: number, count: number, write: WriteBytes): number | Promise<number> {
    if (!this.writes.size) {
      const served = this.cache?.serve(id, offset, count, write);
      if (served !== undefined) return served;
    }
    return this.readLater(id, offset, count, write);
  }
  private async readLater(
    id: number,
    offset: number,
    count: number,
    write: WriteBytes,
  ): Promise<number> {
    if (this.cache && this.writes.size) {
      await Promise.all(this.writes);
      const served = this.cache?.serve(id, offset, count, write);
      if (served !== undefined) return served;
    }
    await this.database();
    const run = <T>(operation: (stores: SaveStores) => Promise<T>): Promise<T> =>
      this.run("readonly", operation);
    if (this.cache) return this.cache.load(run, id, offset, count, write);
    return (await run((stores) => readStored(stores, { id, offset, count }, write))).total;
  }
  async close(): Promise<void> {
    const { connection } = this;
    this.right?.stopWaiting();
    // Whoever opened it has been told why it failed, and nothing of it is left to close.
    const db = await connection?.catch(() => undefined);
    // The page may go away right after this, which aborts what is still being written.
    await Promise.all(this.writes);
    db?.close();
    if (this.connection === connection) this.connection = undefined;
    this.dropCache();
    await this.leave?.();
  }
}
/** Undoes what a crash left behind: files that no path leads to, and counts of open files. */
async function recover({ inodes, chunks }: SaveStores): Promise<void> {
  for (const id of await inodes.keys()) {
    const node = await inodes.get(id);
    if (!node) throw new Error("Guest inode disappeared during recovery.");
    if (!node.linked) {
      await chunks.deleteInode(id);
      await inodes.delete(id);
    } else if (node.refs) {
      node.refs = 0;
      await inodes.put(id, node);
    }
  }
}
