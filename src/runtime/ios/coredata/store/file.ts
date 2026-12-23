import { loadSqlite } from "../../../sqlite/engine";
import { ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { Database, isDatabase } from "./database";
import type { StoreFiles } from "./files";
import type { ObjectId } from "./cells";
import type { Records } from "./records";
import { withLog } from "./wal";

const LOG = "-wal";
const LOG_INDEX = "-shm";
const HEADER_BYTES = 100;

/** Identifies a version of a database file: SQLite counts every change in its header. */
const mark = (image: Uint8Array): string =>
  `${image.length}:${image.subarray(0, HEADER_BYTES).join()}`;

async function writeImage(files: StoreFiles, path: string, image: Uint8Array): Promise<void> {
  try {
    await files.writeFile(path, image);
  } catch {
    throw new CoreDataError(ErrorCode.FileWrite, `Failed to write the store at ${path}`);
  }
}
/** An open database and the file it is kept in, shared by all stores on that file. */
export class StoreFile {
  /** The records of each store on the file, whose caches a save elsewhere makes stale. */
  readonly #holders = new Set<Records>();
  #mark: string;
  constructor(
    readonly path: string | undefined,
    readonly database: Database,
    private readonly files: PathWrites,
    image: Uint8Array,
    private readonly closed: () => void,
    /** Whether there is a log beside the file, which must be gone before the file changes. */
    private logged = false,
  ) {
    this.#mark = mark(image);
  }
  holds(image: Uint8Array): boolean {
    return this.#mark === mark(image);
  }
  hold(records: Records): void {
    this.#holders.add(records);
  }
  release(records: Records): void {
    this.#holders.delete(records);
    this.closeUnheld();
  }
  /** Closes the database when no store is on it, once it has been written. */
  closeUnheld(): void {
    if (this.#holders.size) return;
    this.closed();
    void this.files.settled(this.path).then(() => this.database.close());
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
  /** Goes back to an earlier image of the database. */
  restore(image: Uint8Array): void {
    this.database.load(image);
    for (const records of this.#holders) records.forgetAll();
  }
  /** Writes the database to its file, after any write under way. */
  async flush(): Promise<void> {
    const { path } = this;
    if (path === undefined) return;
    await this.files.write(path, async (files) => {
      const image = this.database.image();
      await this.#foldLog(files, path);
      await writeImage(files, path, image);
      this.#mark = mark(image);
    });
  }
  /** Moves what a log beside the file holds into it. */
  async fold(): Promise<void> {
    const { path } = this;
    if (path !== undefined) await this.files.write(path, (files) => this.#foldLog(files, path));
  }
  async #foldLog(files: StoreFiles, path: string): Promise<void> {
    if (this.logged) await foldLog(files, path);
    this.logged = false;
  }
}
/** Lets the writes to one path happen one after another, and readers wait for them. */
class PathWrites {
  readonly #last = new Map<string, Promise<void>>();
  constructor(private readonly files: StoreFiles) {}
  async settled(path: string | undefined): Promise<void> {
    if (path !== undefined) await this.#last.get(path);
  }
  write(path: string, work: (files: StoreFiles) => Promise<void>): Promise<void> {
    const written = this.settled(path).then(() => work(this.files));
    const last = written.then(
      () => undefined,
      () => undefined,
    );
    this.#last.set(path, last);
    void last.then(() => {
      if (this.#last.get(path) === last) this.#last.delete(path);
    });
    return written;
  }
}
interface FoundFile {
  readonly image: Uint8Array;
  readonly exists: boolean;
  /** Whether there is a write-ahead log. */
  readonly logged: boolean;
}
/** Every store file the app has open, by path. */
export class OpenFiles {
  readonly #open = new Map<string, StoreFile>();
  readonly #writes: PathWrites;
  constructor(private readonly files: StoreFiles) {
    this.#writes = new PathWrites(files);
  }
  /** The contents of a database file with its write-ahead log applied; empty without a file. */
  async read(path: string): Promise<FoundFile> {
    await this.#writes.settled(path);
    const bytes = await this.files.readFile(path),
      log = await this.files.readFile(path + LOG);
    if (bytes?.length && !isDatabase(bytes))
      throw new CoreDataError(ErrorCode.FileCorrupt, "The file is not a Core Data store");
    // Without a database SQLite takes a log for a leftover and deletes it.
    const image = bytes?.length ? withLog(bytes, log) : new Uint8Array();
    return { image, exists: bytes !== undefined, logged: Boolean(log?.length) };
  }
  async open(path: string | undefined, readOnly: boolean): Promise<StoreFile> {
    const engine = await loadSqlite();
    if (path === undefined)
      return this.#keep(path, new Database(engine, new Uint8Array()), new Uint8Array());
    const { image, exists, logged } = await this.read(path);
    if (readOnly && !exists)
      throw new CoreDataError(ErrorCode.NoSuchFile, `There is no store at ${path}`);
    if (readOnly && !image.length)
      throw new CoreDataError(ErrorCode.FileCorrupt, `The store at ${path} is empty`);
    const known = exists ? this.#open.get(path) : undefined;
    if (known?.holds(image)) return known;
    return this.#keep(path, new Database(engine, image), image, logged);
  }
  #keep(
    path: string | undefined,
    database: Database,
    image: Uint8Array,
    logged = false,
  ): StoreFile {
    const closed = () => {
      if (path !== undefined && this.#open.get(path) === file) this.#open.delete(path);
    };
    const file: StoreFile = new StoreFile(path, database, this.#writes, image, closed, logged);
    if (path !== undefined) this.#open.set(path, file);
    return file;
  }
  /** Puts a database in the place of the one at a path. */
  replace(path: string, image: Uint8Array): Promise<void> {
    return this.#writes.write(path, async (files) => {
      await foldLog(files, path);
      await writeImage(files, path, image);
    });
  }
  remove(path: string): Promise<void> {
    return this.#writes.write(path, async (files) => {
      await foldLog(files, path);
      await files.remove(path);
    });
  }
}
/**
 * Moves the log of a file into it and removes the log. This comes before any other change to the
 * file: SQLite would apply the log to the new contents if the app ended between the two.
 */
async function foldLog(files: StoreFiles, path: string): Promise<void> {
  const log = await files.readFile(path + LOG),
    bytes = log?.length ? await files.readFile(path) : undefined;
  if (bytes && isDatabase(bytes)) await writeImage(files, path, withLog(bytes, log));
  for (const suffix of [LOG, LOG_INDEX]) await files.remove(path + suffix);
}
