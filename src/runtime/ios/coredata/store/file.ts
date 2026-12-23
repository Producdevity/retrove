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

/** An open database and the file it is kept in, shared by all stores on that file. */
export class StoreFile {
  /** The records of each store on the file, whose caches a save elsewhere makes stale. */
  readonly #holders = new Set<Records>();
  #writing: Promise<void> = Promise.resolve();
  #mark: string;
  constructor(
    readonly path: string | undefined,
    readonly database: Database,
    private readonly files: StoreFiles,
    image: Uint8Array,
    private readonly closed: () => void,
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
    if (this.#holders.size) return;
    this.closed();
    void this.#writing.then(() => this.database.close());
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
  /** Writes the database to its file, after any write under way. */
  flush(): Promise<void> {
    const { path } = this;
    if (path === undefined) return Promise.resolve();
    const write = async () => {
      const image = this.database.image();
      this.#mark = mark(image);
      try {
        await this.files.writeFile(path, image);
      } catch {
        throw new CoreDataError(ErrorCode.FileWrite, `Failed to write the store at ${path}`);
      }
    };
    const written = this.#writing.then(write);
    this.#writing = written.catch(() => undefined);
    return written;
  }
}
/** Every store file the app has open, by path. */
export class OpenFiles {
  readonly #open = new Map<string, StoreFile>();
  constructor(private readonly files: StoreFiles) {}

  /** The contents of a database file with its write-ahead log applied. */
  async read(path: string): Promise<{ image: Uint8Array; logged: boolean } | undefined> {
    const bytes = await this.files.readFile(path);
    if (!bytes) return undefined;
    const log = await this.files.readFile(path + LOG);
    if (bytes.length && !isDatabase(bytes))
      throw new CoreDataError(ErrorCode.FileCorrupt, "The file is not a Core Data store");
    return { image: withLog(bytes, log), logged: Boolean(log?.length) };
  }
  async open(path: string | undefined, readOnly: boolean): Promise<StoreFile> {
    const engine = await loadSqlite();
    const found = path === undefined ? undefined : await this.read(path);
    if (path === undefined || !found) {
      if (path !== undefined && readOnly)
        throw new CoreDataError(ErrorCode.NoSuchFile, `There is no store at ${path}`);
      return this.#keep(path, new Database(engine, new Uint8Array()), new Uint8Array());
    }
    const known = this.#open.get(path);
    if (known?.holds(found.image)) return known;
    const file = this.#keep(path, new Database(engine, found.image), found.image);
    if (found.logged && !readOnly) {
      await file.flush();
      await this.files.remove(path + LOG);
      await this.files.remove(path + LOG_INDEX);
    }
    return file;
  }
  #keep(path: string | undefined, database: Database, image: Uint8Array): StoreFile {
    const file: StoreFile = new StoreFile(path, database, this.files, image, () => {
      if (path !== undefined && this.#open.get(path) === file) this.#open.delete(path);
    });
    if (path !== undefined) this.#open.set(path, file);
    return file;
  }
  /** Puts a database in the place of the one at a path. */
  async replace(path: string, image: Uint8Array): Promise<void> {
    for (const suffix of [LOG, LOG_INDEX]) await this.files.remove(path + suffix);
    await this.files.writeFile(path, image);
  }
  async copy(path: string, image: Uint8Array): Promise<void> {
    await this.files.writeFile(path, image);
  }
  async remove(path: string): Promise<void> {
    for (const suffix of ["", LOG, LOG_INDEX]) await this.files.remove(path + suffix);
  }
}
