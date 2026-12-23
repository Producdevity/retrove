import type { WaitPoll } from "../../ios/threads/thread-types";
import { SqliteCode, type SqliteEngine } from "../engine";
import { UnreadableFile, type DatabaseStorage } from "../guest-files";
import { DatabaseFileSystem } from "./file-system";
import { withLog } from "./log-format";
import { Saves } from "./saves";
import { SharedDatabase } from "./shared-database";

const LOG = "-wal";
/** What a write-ahead log and its index leave beside a database. */
const LEFTOVERS = [LOG, "-shm"];
let systems = 0;

export interface DatabaseHost extends DatabaseStorage {
  readonly engine: () => Promise<SqliteEngine>;
  /** Lets other guest threads run until `poll` answers. */
  readonly wait: (poll: WaitPoll) => Promise<void>;
  readonly warn: (message: string, details: Record<string, unknown>) => void;
}
/** A file SQLite asked for that is not loaded. */
export interface WantedFile {
  readonly path: string;
  readonly creates: boolean;
}
interface Offer {
  readonly database?: SharedDatabase;
  readonly failure?: Error;
}
export interface OpenedDatabase {
  readonly code: number;
  readonly db: number;
  /** The file behind it, if it is one. */
  readonly database: SharedDatabase | undefined;
  /** Why a file could not be read. */
  readonly failure: Error | undefined;
}
/** The database files of one app. All connections to a file use the same contents. */
export class SharedDatabases {
  readonly #open = new Map<number | string, SharedDatabase>();
  /** By the names SQLite's files in memory have. */
  readonly #named = new Map<string, SharedDatabase>();
  #system: Promise<{ engine: SqliteEngine; vfs: DatabaseFileSystem }> | undefined;
  #offers: ReadonlyMap<string, Offer> | undefined;
  #wanted: WantedFile | undefined;
  #finding: Promise<unknown> = Promise.resolve();
  /** SQLite's memory holds the files of every app of the page. */
  readonly #name = `retrove-${++systems}`;
  #last = 0;
  /** Whether a connection with a timeout met a lock since this was last cleared. */
  slept = false;
  /** Counts the locks given up. */
  releases = 0;
  readonly saves: Saves;
  constructor(readonly host: DatabaseHost) {
    this.saves = new Saves(host, (database) => this.#dropUnused(database));
  }
  #load() {
    return (this.#system ??= this.host.engine().then((engine) => {
      const vfs = new DatabaseFileSystem(
        engine,
        {
          find: (path, creates) => this.#find(path, creates),
          slept: () => {
            this.slept = true;
          },
          committed: (database) => this.saves.changed(database),
          closed: (database) => this.#dropUnused(database),
        },
        this.#name,
      );
      this.saves.start(engine, vfs.name);
      return { engine, vfs };
    }));
  }
  engine(): Promise<SqliteEngine> {
    return this.#load().then(({ engine }) => engine);
  }
  #find(path: string, creates: boolean): SharedDatabase | undefined {
    const named = this.#named.get(path);
    if (named) return named;
    const offer = this.#offers?.get(path);
    if (offer) return offer.database;
    this.#wanted = { path, creates };
    return undefined;
  }
  /** The file a call failed without, once. */
  takeWanted(): WantedFile | undefined {
    const wanted = this.#wanted;
    this.#wanted = undefined;
    return wanted;
  }
  /** Runs `attempt` again with the file it wanted, and with those it then wants. */
  async load<T>(wanted: WantedFile, attempt: (offer: Offer | undefined) => T): Promise<T> {
    const offers = new Map<string, Offer>();
    let next = wanted;
    try {
      for (;;) {
        offers.set(next.path, await this.#prepare(next));
        this.#offers = offers;
        const result = attempt(offers.get(wanted.path));
        this.#offers = undefined;
        const more = this.takeWanted();
        if (!more) return result;
        next = more;
      }
    } finally {
      this.#offers = undefined;
      for (const { database } of offers.values())
        if (database) {
          database.users--;
          this.#dropUnused(database);
        }
    }
  }
  async open(name: Uint8Array, flags: number): Promise<OpenedDatabase> {
    const { engine, vfs } = await this.#load();
    const first = engine.open(name, flags, vfs.name),
      wanted = this.takeWanted();
    if (!wanted) return { ...first, database: undefined, failure: undefined };
    engine.number("sqlite3_close_v2", first.db);
    return this.load(wanted, (offer) => {
      const { code, db } = engine.open(name, flags, vfs.name);
      const database = code === SqliteCode.Ok ? offer?.database : undefined;
      return { code, db, database, failure: offer?.failure };
    });
  }
  /** Finds files one after another, so that two calls never load the same one. */
  #prepare(wanted: WantedFile): Promise<Offer> {
    const offer = this.#finding.then(() => this.#stored(wanted));
    this.#finding = offer.catch(() => undefined);
    return offer;
  }
  async #stored({ path, creates }: WantedFile): Promise<Offer> {
    try {
      const identity = await this.host.identify(path, creates);
      if (!identity) return {};
      const { file, version, writable } = identity,
        known = this.#open.get(file);
      if (known) {
        // Counted from here on, so that it stays while the contents load.
        known.users++;
        known.writable = writable;
        try {
          if (known.version !== version) await this.#refresh(known, path, version);
        } catch (error) {
          known.users--;
          throw error;
        }
        return { database: known };
      }
      const { bytes, leftovers } = await this.#contents(path);
      const { vfs } = await this.#load(),
        id = `/${this.#name}/${++this.#last}`,
        database = new SharedDatabase(vfs.files, { path, file }, id, () => {
          this.releases++;
        });
      database.users++;
      database.writable = writable;
      database.fill(bytes, version);
      database.leftovers = leftovers;
      this.#open.set(file, database);
      this.#named.set(id, database);
      return { database };
    } catch (error) {
      if (!(error instanceof UnreadableFile)) throw error;
      this.host.warn("SQLite database is unreadable", { path, message: error.message });
      return { failure: error };
    }
  }
  async #contents(path: string) {
    const bytes = (await this.host.read(path)) ?? new Uint8Array(),
      log = await this.host.read(path + LOG);
    // Without a database SQLite takes a log for a leftover and deletes it.
    return {
      bytes: log && bytes.length ? withLog(bytes, log) : bytes,
      leftovers: log ? LEFTOVERS : [],
    };
  }
  /** Takes over what the app itself wrote to a file whose connections are at rest. */
  async #refresh(database: SharedDatabase, path: string, version: string): Promise<void> {
    const rests = (): boolean => database.locks.free() && !this.saves.has(database);
    if (!rests()) return;
    const { bytes, leftovers } = await this.#contents(path);
    if (!rests()) return;
    database.fill(bytes, version);
    database.leftovers = leftovers;
    database.replacements++;
  }
  #dropUnused(database: SharedDatabase): void {
    if (database.users || this.saves.has(database)) return;
    const { file } = database.origin;
    if (this.#open.get(file) !== database) return;
    this.#open.delete(file);
    for (const [name, each] of this.#named) if (each === database) this.#named.delete(name);
    database.close();
  }
}
