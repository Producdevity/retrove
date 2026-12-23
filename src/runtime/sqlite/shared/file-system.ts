import { OpenFlag, SqliteCode, type SqliteEngine } from "../engine";
import { Trampolines, type Implementation } from "../trampoline";
import { FileKind, MemoryFiles, Method, Vfs } from "./memory-file";
import type { DatabaseUser, SharedDatabase, SideFile } from "./shared-database";
import { LockLevel } from "./locks";

const CANNOT_OPEN = 14;
const DECODER = new TextDecoder();
/** SQLITE_FCNTL_SYNC comes before a commit that wrote pages, SQLITE_FCNTL_COMMIT_PHASETWO after any. */
const Control = { Sync: 21, Committed: 22 } as const;
const INDEX_VERSION = 2;

export interface Databases {
  /** The database to open for a name, or undefined when there is none or it is not loaded yet. */
  find(name: string, creates: boolean): SharedDatabase | undefined;
  /** A connection with a timeout met a lock and would sleep, which stops all threads. */
  slept(): void;
  committed(database: SharedDatabase): void;
  closed(database: SharedDatabase): void;
}
/**
 * The files of SQLite connections. SQLite's own memory files hold the bytes, so that reading and
 * writing stays inside the module; this adds the locks and logs those files lack.
 */
export class DatabaseFileSystem {
  /** The sqlite3_vfs name to open databases with. */
  readonly name: number;
  readonly files: MemoryFiles;
  readonly #trampolines: Trampolines;
  readonly #users = new Map<number, DatabaseUser>();
  /** Journals and logs, by the pointers SQLite names them with. */
  readonly #beside = new Map<number, SideFile>();
  readonly #besideUsed = new Map<number, SideFile>();
  #mainMethods = 0;
  #besideMethods = 0;
  constructor(
    private readonly engine: SqliteEngine,
    private readonly databases: Databases,
    name: string,
  ) {
    this.files = new MemoryFiles(engine);
    this.#trampolines = new Trampolines(engine);
    this.name = engine.copyString(new TextEncoder().encode(name));
    const vfs = engine.allocate(Vfs.Size);
    engine.write(vfs, engine.read(this.files.vfs, Vfs.Size));
    engine.setWord(vfs + Vfs.Name, this.name);
    this.#replace(vfs, Vfs.Open, "iiiii>i", (_vfs, name, file, flags, output) =>
      this.#open(name, file, flags, output),
    );
    this.#replace(vfs, Vfs.Delete, "iii>i", (_vfs, name) => {
      const file = this.#beside.get(name);
      if (file) file.exists = false;
      return SqliteCode.Ok;
    });
    this.#replace(vfs, Vfs.Access, "iiii>i", (_vfs, name, _flags, output) => {
      engine.setWord(output, Number(this.#beside.get(name)?.exists ?? false));
      return SqliteCode.Ok;
    });
    this.#replace(vfs, Vfs.Sleep, "ii>i", (_vfs, microseconds) => {
      databases.slept();
      return microseconds;
    });
    const code = engine.number("sqlite3_vfs_register", vfs, 0);
    if (code !== SqliteCode.Ok) throw new Error(`SQLite refused a file system (code ${code})`);
  }
  #replace(
    table: number,
    offset: number,
    signature: string,
    run: (...args: [number, number, number, number, number]) => number | undefined,
  ): void {
    const plain: Implementation = (...args) => {
      const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0] = args;
      return run(Number(first), Number(second), Number(third), Number(fourth), Number(fifth));
    };
    this.engine.setWord(table + offset, this.#trampolines.install(signature, plain));
  }
  #open(name: number, file: number, flags: number, output: number): number {
    if (flags & FileKind.Main) return this.#openMain(name, file, flags, output);
    const beside = name ? this.#beside.get(name) : undefined;
    // What has no name SQLite asks for again is a file of its own.
    if (!beside) return this.files.open(0, file, flags, output);
    const code = this.files.open(beside.name, file, flags, output);
    if (code !== SqliteCode.Ok) return code;
    this.#besideMethods ||= this.#methodsLike(file, (methods) => this.#addClosing(methods));
    this.engine.setWord(file, this.#besideMethods);
    this.#besideUsed.set(file, beside);
    beside.users++;
    beside.exists = true;
    return code;
  }
  #openMain(name: number, file: number, flags: number, output: number): number {
    const { engine } = this,
      path = DECODER.decode(engine.cString(name)),
      database = this.databases.find(path, (flags & OpenFlag.Create) !== 0);
    const refused = !database && CANNOT_OPEN;
    const code = refused || this.files.open(database?.name ?? 0, file, flags, output);
    if (!database || code !== SqliteCode.Ok) {
      // Without methods SQLite does not close the file.
      engine.setWord(file, 0);
      return code;
    }
    this.#mainMethods ||= this.#methodsLike(file, (methods) => this.#addLocks(methods));
    engine.setWord(file, this.#mainMethods);
    const writes = (flags & OpenFlag.ReadWrite) !== 0 && database.writable;
    if (output) engine.setWord(output, writes ? flags : (flags & ~OPEN_MODES) | OpenFlag.ReadOnly);
    const names = this.#nameSideFiles(name, database);
    this.#users.set(file, { database, names, level: LockLevel.None, wrote: false });
    database.users++;
    return code;
  }
  /** Finds the names of the journal and the log, which follow that of the database and its options. */
  #nameSideFiles(name: number, database: SharedDatabase): number[] {
    const { engine } = this,
      after = (at: number): number => at + engine.cString(at).length + 1;
    let at = after(name);
    while (engine.view(at, 1)[0]) at = after(at);
    const [journal, log] = [at + 1, after(at + 1)];
    this.#beside.set(journal, database.journal);
    this.#beside.set(log, database.log);
    return [journal, log];
  }
  #methodsLike(file: number, change: (methods: number) => void): number {
    const { engine } = this,
      methods = engine.allocate(Method.Bytes);
    engine.write(methods, new Uint8Array(Method.Bytes));
    engine.write(methods, engine.read(engine.word(file), Method.MapIndex));
    engine.setWord(methods + Method.Version, 1);
    change(methods);
    return methods;
  }
  #addClosing(methods: number): void {
    const close = this.engine.word(methods + Method.Close);
    this.#replace(methods, Method.Close, "i>i", (file) => {
      const beside = this.#besideUsed.get(file);
      this.#besideUsed.delete(file);
      if (beside && !--beside.users) beside.exists = false;
      return this.engine.call(close, file);
    });
  }
  #user(file: number): DatabaseUser {
    const user = this.#users.get(file);
    if (!user) throw new Error("SQLite used a database file that is not open.");
    return user;
  }
  #addLocks(methods: number): void {
    const { engine } = this,
      close = engine.word(methods + Method.Close),
      control = engine.word(methods + Method.Control);
    this.#replace(methods, Method.Close, "i>i", (file) => {
      const user = this.#user(file),
        { database } = user;
      database.index.leave(file);
      database.locks.giveUp(user, LockLevel.None);
      this.#users.delete(file);
      for (const name of user.names) this.#beside.delete(name);
      const code = engine.call(close, file);
      database.users--;
      this.databases.closed(database);
      return code;
    });
    this.#replace(methods, Method.Lock, "ii>i", (file, level) => {
      const user = this.#user(file);
      return user.database.locks.take(user, level);
    });
    this.#replace(methods, Method.Unlock, "ii>i", (file, level) => {
      const user = this.#user(file);
      user.database.locks.giveUp(user, level);
      return SqliteCode.Ok;
    });
    this.#replace(methods, Method.CheckReserved, "ii>i", (file, output) => {
      engine.setWord(output, Number(this.#user(file).database.locks.reserved));
      return SqliteCode.Ok;
    });
    this.#replace(methods, Method.Control, "iii>i", (file, operation, argument) => {
      if (operation === Control.Sync) this.#user(file).wrote = true;
      if (operation === Control.Committed) {
        const user = this.#user(file);
        if (user.database.changedBy(user)) this.databases.committed(user.database);
      }
      return engine.call(control, file, operation, argument);
    });
    this.#addIndex(methods);
  }
  #addIndex(methods: number): void {
    const { engine } = this;
    engine.setWord(methods + Method.Version, INDEX_VERSION);
    this.#replace(methods, Method.MapIndex, "iiiii>i", (file, index, size, extend, output) => {
      engine.setWord(
        output,
        this.#user(file).database.index.region(file, index, size, Boolean(extend)),
      );
      return SqliteCode.Ok;
    });
    this.#replace(methods, Method.LockIndex, "iiii>i", (file, first, count, request) =>
      this.#user(file).database.index.lock(file, first, count, request),
    );
    this.#replace(methods, Method.IndexBarrier, "i>", () => undefined);
    this.#replace(methods, Method.UnmapIndex, "ii>i", (file) => {
      this.#user(file).database.index.leave(file);
      return SqliteCode.Ok;
    });
  }
}
const OPEN_MODES = OpenFlag.ReadOnly | OpenFlag.ReadWrite | OpenFlag.Create;
