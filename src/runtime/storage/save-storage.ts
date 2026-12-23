import { SaveDatabase } from "./names";
import { requestResult, transaction, type TransactionOptions } from "../../storage/database";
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
}
export class SaveStorage {
  private connection: Promise<IDBDatabase> | undefined;
  private releaseLease: (() => void) | undefined;
  private lease: Promise<void> | undefined;
  private right: CacheRight | undefined;
  /** Present only while no other tab can write to these saves. */
  private cache: SaveCache | undefined;
  /** Writes asked for and not yet committed; settled even when they fail. */
  private readonly writes = new Set<Promise<void>>();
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
    if (this.connection) return this.connection;
    const open = this.environment.factory.open(
      SaveDatabase.Prefix + this.namespace,
      SaveDatabase.Version,
    );
    open.onupgradeneeded = () => {
      const paths = open.result.createObjectStore(SaveStore.Paths);
      open.result.createObjectStore(SaveStore.Inodes, { autoIncrement: true });
      open.result.createObjectStore(SaveStore.Chunks);
      for (const path of homeDirectories) paths.add({ dir: true }, path);
    };
    this.connection = requestResult(open)
      .then(async (db) => {
        db.onversionchange = () => {
          db.close();
          this.dropCache();
          void this.right?.release();
          this.releaseLease?.();
          this.connection = undefined;
        };
        db.onclose = () => this.dropCache();
        try {
          await this.acquireLease(db);
          await this.openCache();
          return db;
        } catch (error) {
          db.close();
          throw error;
        }
      })
      .catch((error: unknown) => {
        this.connection = undefined;
        throw error;
      });
    return this.connection;
  }
  private async acquireLease(db: IDBDatabase): Promise<void> {
    const manager = this.environment.locks;
    if (!manager) return;
    const name = SaveDatabase.LeasePrefix + this.namespace;
    await manager.request(name, { ifAvailable: true }, async (exclusive) => {
      if (!exclusive) return;
      await this.transact(db, "readwrite", async ({ inodes, chunks }) => {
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
      });
    });
    await new Promise<void>((ready, failed) => {
      this.lease = manager
        .request(name, { mode: "shared" }, () => {
          const released = new Promise<void>((resolve) => {
            this.releaseLease = resolve;
          });
          ready();
          return released;
        })
        .then(
          () => undefined,
          (error: unknown) => {
            failed(error);
          },
        );
    });
  }
  private async openCache(): Promise<void> {
    const { locks, cacheBytes } = this.environment;
    if (!locks) return;
    const right = new CacheRight(locks, this.namespace, () => this.dropCache());
    this.right = right;
    await right.acquire();
    if (!right.sole) return;
    this.cache = new SaveCache((delta) => gauges.add(Gauge.FileCacheBytes, delta), cacheBytes);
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
      options,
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
    try {
      if (this.connection) (await this.connection).close();
    } finally {
      this.connection = undefined;
      this.dropCache();
      await this.right?.release();
      this.right = undefined;
      this.releaseLease?.();
      await this.lease;
      this.releaseLease = undefined;
      this.lease = undefined;
    }
  }
}
