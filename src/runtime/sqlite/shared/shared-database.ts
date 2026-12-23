import { OpenFlag, SqliteCode, type SqliteEngine } from "../engine";
import { withLog } from "./log-format";
import { LockLevel, FileLocks, type LockHolder } from "./locks";
import { LogIndex } from "./log-index";
import { MemoryFile, type MemoryFiles } from "./memory-file";

/** Bytes 18 and 19 of a database hold its journal mode: 1 for a rollback journal, 2 for a log. */
const Format = { Write: 18, Read: 19, Rollback: 1, Log: 2 } as const;
const ENCODER = new TextEncoder();

/** A journal or log of a database: SQLite's own file in memory, there while a connection has it. */
export interface SideFile {
  readonly name: number;
  users: number;
  exists: boolean;
}
/** A connection's use of a database. */
export interface DatabaseUser extends LockHolder {
  readonly database: SharedDatabase;
  /** SQLite's pointers to the names of the journal and the log. */
  readonly names: readonly number[];
  /** Whether pages were written since the last commit. */
  wrote: boolean;
}
export interface DatabaseOrigin {
  readonly path: string;
  readonly file: number | string;
}
/** The contents of one database file, which all of its connections use. */
export class SharedDatabase {
  readonly locks: FileLocks;
  readonly index: LogIndex;
  /** The names the files have among SQLite's files in memory. */
  readonly name: number;
  readonly journal: SideFile;
  readonly log: SideFile;
  readonly #kept: MemoryFile;
  /** Open connections, and calls about to open one. */
  users = 0;
  /** Whether the stored file may be changed. */
  writable = true;
  /** The version of the stored file that these contents came from or went to. */
  version = "";
  /** Files beside the stored one that its next change takes in or makes obsolete. */
  leftovers: readonly string[] = [];
  /** Whether the stored file is no more; what is committed now is for the open connections only. */
  gone = false;
  /** How often another file's contents took the place of these. */
  replacements = 0;
  constructor(
    private readonly files: MemoryFiles,
    readonly origin: DatabaseOrigin,
    id: string,
    released: () => void,
  ) {
    const { engine } = files,
      name = (suffix: string): number => engine.copyString(ENCODER.encode(id + suffix)),
      beside = (suffix: string): SideFile => ({
        ...{ name: name(suffix), users: 0, exists: false },
      });
    this.locks = new FileLocks(released);
    this.index = new LogIndex(engine, released);
    this.name = name("");
    this.journal = beside("-journal");
    this.log = beside("-wal");
    this.#kept = new MemoryFile(files, this.name);
  }
  get saves(): boolean {
    return this.writable && !this.gone;
  }
  fill(bytes: Uint8Array, version: string): void {
    const logged = bytes[Format.Read] === Format.Log;
    if (logged && !this.writable) {
      // On a device a database that cannot be written does not open while it asks for a log.
      const plain = bytes.slice();
      plain[Format.Write] = plain[Format.Read] = Format.Rollback;
      this.#kept.replace(plain);
    } else this.#kept.replace(bytes);
    this.version = version;
  }
  /** Whether the commit that just ended changed anything. */
  changedBy(user: DatabaseUser): boolean {
    const changed = this.log.exists ? this.index.changed() : user.wrote;
    user.wrote = false;
    return changed;
  }
  /** The file as SQLite would leave it, with everything committed so far. */
  image(engine: SqliteEngine, vfs: number): Uint8Array {
    if (!this.log.exists) return this.#kept.read();
    if (this.locks.exclusive) return this.#merged();
    // Another connection can tell which pages are in the log.
    const { code, db } = engine.open(engine.cString(this.name), OpenFlag.ReadWrite, vfs);
    try {
      if (code !== SqliteCode.Ok) throw new Error(`SQLite did not open a file (code ${code})`);
      return engine.save(db);
    } finally {
      engine.number("sqlite3_close_v2", db);
    }
  }
  /** The same when a connection keeps the database to itself. */
  #merged(): Uint8Array {
    const log = new MemoryFile(this.files, this.log.name);
    try {
      return withLog(this.#kept.read(), log.read());
    } finally {
      log.close();
    }
  }
  /** Whether a lock would keep a connection without one from writing. */
  get busy(): boolean {
    if (!this.log.exists) return !this.locks.free();
    return this.locks.exclusive || this.index.writing;
  }
  /** Keeps every connection from writing, but not from reading, until the returned function runs. */
  hold(): () => void {
    const holder: LockHolder = { level: LockLevel.None };
    for (const level of [LockLevel.Shared, LockLevel.Reserved]) this.locks.take(holder, level);
    const letWrite = this.index.holdWriters();
    return () => {
      letWrite();
      this.locks.giveUp(holder, LockLevel.None);
    };
  }
  close(): void {
    const { engine } = this.files;
    this.#kept.close();
    for (const name of [this.name, this.journal.name, this.log.name]) engine.free(name);
  }
}
