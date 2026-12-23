import { OpenFlag, SqliteCode } from "../../../sqlite/engine";
import type { SharedDatabases } from "../../../sqlite/shared/databases";
import type { SharedDatabase } from "../../../sqlite/shared/shared-database";
import { endingBy } from "../../threads/timed-wait";
import { ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { change } from "./changes";
import { Database } from "./database";
import type { StoreFiles } from "./files";
import type { ObjectId } from "./cells";
import type { Records } from "./records";

const encoder = new TextEncoder();
/** The files of a SQLite database, in the order that never leaves a log another one would use. */
const SUFFIXES = ["", "-wal", "-shm"];

interface Kept {
  readonly databases: SharedDatabases;
  readonly shared: SharedDatabase;
}
/** The connection all stores on one file use, or a database in memory. */
export class StoreFile {
  /** The records of each store on the file, whose caches a save elsewhere makes stale. */
  readonly #holders = new Set<Records>();
  #closed = false;
  /** The last key given out in each table, which the next save stores. */
  readonly lastKeys = new Map<string, number>();
  constructor(
    readonly database: Database,
    private readonly kept?: Kept,
    private readonly closed?: () => void,
  ) {}
  get lasting(): boolean {
    return this.kept !== undefined;
  }
  /** Whether another connection, or a save on its way to the disk, keeps this one from writing. */
  get busy(): boolean {
    return this.kept?.shared.busy ?? false;
  }
  /** Whether everything committed is on the disk. */
  get stored(): boolean {
    return !this.kept?.databases.saves.has(this.kept.shared);
  }
  hold(records: Records): void {
    this.#holders.add(records);
  }
  release(records: Records): void {
    this.#holders.delete(records);
    this.closeUnheld();
  }
  /** Closes the database when no store is on it. */
  closeUnheld(): void {
    if (this.#holders.size || this.#closed) return;
    this.#closed = true;
    this.closed?.();
    this.database.close();
  }
  /** Tells the other stores on the file which records changed. */
  changed(source: Records, ids: readonly ObjectId[]): void {
    for (const records of this.#holders)
      if (records !== source)
        for (const id of ids) {
          const own = records.known(id);
          if (own) records.forget(own);
        }
  }
  /** Lets other threads run until a lock on the file is given up, at most until a time. */
  async unlocked(until: number): Promise<void> {
    if (!this.kept) return;
    const { databases } = this.kept,
      { releases } = databases;
    const poll = (): number | undefined =>
      databases.releases !== releases || performance.now() >= until ? 1 : undefined;
    await databases.host.wait(endingBy(poll, until));
  }
  /** Keeps others from writing while what was committed is stored. */
  lock(): () => void {
    return this.kept?.shared.hold() ?? (() => undefined);
  }
  /** Stores what was committed. */
  async flush(): Promise<void> {
    await this.kept?.databases.saves.store();
  }
  /** Replaces everything in the file. */
  replace(image: Uint8Array): void {
    this.database.replace(image);
    for (const records of this.#holders) records.forgetAll();
  }
  /** Goes back to `image` after a failure; `stored` tells that the disk still holds the same. */
  restore(image: Uint8Array, stored: boolean): void {
    this.replace(image);
    if (stored && this.kept) this.kept.databases.saves.forget(this.kept.shared);
  }
  /** Moves what a log beside the file holds into it. */
  async fold(): Promise<void> {
    const { kept } = this;
    if (kept?.shared.leftovers.length)
      await change([this], () => kept.databases.saves.changed(kept.shared));
  }
}
/** Every store file the app has open. */
export class OpenFiles {
  readonly #open = new Map<SharedDatabase, StoreFile>();
  constructor(
    private readonly databases: () => SharedDatabases,
    private readonly files: StoreFiles,
  ) {}
  async inMemory(): Promise<StoreFile> {
    return new StoreFile(Database.inMemory(await this.databases().engine()));
  }
  /** Opens the database at a path; `creates` makes an empty one where there is no file. */
  async open(path: string, creates: boolean): Promise<StoreFile> {
    const databases = this.databases(),
      flags = OpenFlag.ReadWrite | (creates ? OpenFlag.Create : 0),
      { code, db, database: shared, failure } = await databases.open(encoder.encode(path), flags),
      database = new Database(await databases.engine(), db);
    if (code !== SqliteCode.Ok || !shared) {
      database.close();
      if (failure) throw new CoreDataError(ErrorCode.FileRead, failure.message);
      throw creates
        ? new CoreDataError(ErrorCode.FileWrite, `Failed to create a store at ${path}`)
        : new CoreDataError(ErrorCode.NoSuchFile, `There is no store at ${path}`);
    }
    const known = this.#open.get(shared);
    if (known) {
      database.close();
      return known;
    }
    const file = new StoreFile(database, { databases, shared }, () => this.#open.delete(shared));
    this.#open.set(shared, file);
    return file;
  }
  /** Puts a database in the place of the one at a path. */
  async replace(path: string, image: Uint8Array): Promise<void> {
    const file = await this.open(path, true);
    try {
      await change([file], () => file.replace(image));
    } finally {
      file.closeUnheld();
    }
  }
  async remove(path: string): Promise<void> {
    // What is still on its way there would otherwise come after the deletion.
    await this.databases().saves.settled();
    for (const suffix of SUFFIXES) await this.files.remove(path + suffix);
  }
}
