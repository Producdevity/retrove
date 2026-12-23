import { NEVER_WAITS, type BusyRule } from "./busy";
import { SqliteCode, type SqliteEngine } from "./engine";
import type { InUse } from "./in-use";
import type { SharedDatabases } from "./shared/databases";
import { Trampolines } from "./trampoline";

const TEXT = new TextDecoder();
const SQL_PREVIEW = 160;
const NO_MEMORY = new TextEncoder().encode("out of memory");

/** Guest memory and calls the libsqlite3 bridge needs. */
export interface SqliteHost {
  read(pointer: number): number;
  write(pointer: number, value: number): void;
  readBytes(pointer: number, length: number): Uint8Array;
  writeBytes(pointer: number, bytes: Uint8Array): void;
  /** Bytes of a guest NUL-terminated string, without the terminator. */
  cString(pointer: number): Uint8Array;
  allocate(bytes: number): number;
  free(pointer: number): void;
  callGuest(implementation: number, args: readonly number[]): Promise<number>;
  /** Runs guest code to completion while SQLite, which cannot wait, is mid-call. */
  callGuestSync(implementation: number, args: readonly number[]): number;
  /** The app's database files. */
  readonly databases: SharedDatabases;
  warn(message: string, details: Record<string, unknown>): void;
}
export interface Connection {
  readonly handle: number;
  readonly db: number;
  /** The name it was opened with. */
  readonly path: string;
  busy: BusyRule;
  /** The trampoline and the argument of the commit hook. */
  commitHook: readonly [number, number];
  closed: boolean;
  message: number;
  /** The latest write of what a call that goes on has committed. */
  kept?: Promise<void> | undefined;
  /** The calls and backups that need it to stay open. */
  running: number;
}
export interface Statement {
  readonly handle: number;
  readonly stmt: number;
  readonly connection: Connection;
  /** Guest copies of the current row's text and blobs, valid until the next step. */
  readonly row: number[];
  readonly names: Map<string, number>;
  readonly uses: InUse;
}

/** Guest handles for SQLite connections and statements. */
export class SqliteObjects {
  readonly connections = new Map<number, Connection>();
  readonly statements = new Map<number, Statement>();
  readonly databases: SharedDatabases;
  /** SQLite's pointer to the connection that latest met a lock it would wait for. */
  asked = 0;
  /** Takes the place of handlers and timeouts: whoever called SQLite does the waiting. */
  readonly #noteBusy: number;
  /** A commit hook that turns the commit into a rollback. */
  readonly #refuse: number;
  constructor(
    readonly host: SqliteHost,
    readonly engine: SqliteEngine,
  ) {
    this.databases = host.databases;
    const table = new Trampolines(engine);
    this.#noteBusy = table.install("ii>i", (db) => {
      this.asked = Number(db);
      return 0;
    });
    this.#refuse = table.install("i>i", () => 1);
  }
  /** A guest copy of `bytes` with a terminator, owned by the caller. */
  guestString(bytes: Uint8Array): number {
    const pointer = this.host.allocate(bytes.length + 1);
    this.host.writeBytes(pointer, bytes);
    this.host.writeBytes(pointer + bytes.length, new Uint8Array(1));
    return pointer;
  }
  /** A guest copy of the message of the latest failure. */
  errorText({ db }: Connection): number {
    const message = db ? this.engine.number("sqlite3_errmsg", db) : 0;
    return this.guestString(message ? this.engine.cString(message) : NO_MEMORY);
  }
  /** Logs a failed call with SQLite's message and, when given, the statement text. */
  reportFailure(call: string, connection: Connection, code: number, sql = 0): void {
    const message = TEXT.decode(
      this.engine.cString(this.engine.number("sqlite3_errmsg", connection.db)),
    );
    const statement = sql ? TEXT.decode(this.engine.cString(sql)).slice(0, SQL_PREVIEW) : "";
    this.host.warn(`SQLite ${call} failed`, { code, message, statement, path: connection.path });
  }
  connection(handle: number): Connection | undefined {
    return this.connections.get(handle);
  }
  /** The connection owning a SQLite database pointer. */
  byDatabase(db: number): Connection | undefined {
    for (const connection of this.connections.values()) if (connection.db === db) return connection;
    return undefined;
  }
  statement(handle: number): Statement | undefined {
    return this.statements.get(handle);
  }
  async open(pathPointer: number, flags: number): Promise<{ code: number; handle: number }> {
    const name = pathPointer ? this.host.cString(pathPointer) : new Uint8Array(),
      { code, db } = await this.databases.open(name, flags),
      handle = this.host.allocate(1);
    this.connections.set(handle, {
      ...{ handle, db, path: TEXT.decode(name), busy: NEVER_WAITS, commitHook: [0, 0] },
      ...{ closed: false, message: 0, running: 0 },
    });
    return { code, handle };
  }
  setBusyRule(connection: Connection, rule: BusyRule): number {
    const { db } = connection,
      noted = rule.handler || rule.timeout ? this.#noteBusy : 0;
    connection.busy = rule;
    return this.engine.number("sqlite3_busy_handler", db, noted, db);
  }
  /** Keeps a statement from committing after the guest left one of its callbacks. */
  refuseCommit({ db, commitHook }: Connection): void {
    const { engine } = this;
    engine.number("sqlite3_commit_hook", db, this.#refuse, 0);
    engine.departures.afterwards(() => engine.number("sqlite3_commit_hook", db, ...commitHook));
  }
  /** Calls SQLite, and stores what it committed even when the guest leaves the call. */
  attempt(connection: Connection, call: () => number): number {
    try {
      return call();
    } catch (error) {
      this.databases.takeWanted();
      if (connection.running) this.keep(connection);
      else this.databases.saves.store()?.catch(() => undefined);
      throw error;
    }
  }
  /** Copies what a call committed that goes on, and waits for the write in the end. */
  keep(connection: Connection): void {
    const stored = this.databases.saves.store();
    // Whoever waits for it hears of a failure.
    stored?.catch(() => undefined);
    connection.kept = stored ?? connection.kept;
  }
  /** Hands on `code` once what the call committed is stored. */
  saved<T extends number | bigint>(code: T): T | Promise<T> {
    return this.databases.saves.store()?.then(() => code) ?? code;
  }
  releaseRow(statement: Statement): void {
    for (const pointer of statement.row.splice(0)) this.host.free(pointer);
  }
  dropStatement(statement: Statement): void {
    this.releaseRow(statement);
    for (const pointer of statement.names.values()) this.host.free(pointer);
    this.statements.delete(statement.handle);
    this.host.free(statement.handle);
  }
  /** `deferred` is sqlite3_close_v2: unfinalized statements stay usable until finalized. */
  close(connection: Connection, deferred: boolean): number | Promise<number> {
    const { db, handle, running } = connection;
    if (!deferred && (running || this.#hasStatements(connection))) return SqliteCode.Busy;
    connection.closed = true;
    if (running) return SqliteCode.Ok;
    this.connections.delete(handle);
    this.host.free(handle);
    if (connection.message) this.host.free(connection.message);
    if (db) this.attempt(connection, () => this.engine.number("sqlite3_close_v2", db));
    const { saves } = this.databases;
    return (saves.store() ?? saves.retry())?.then(() => SqliteCode.Ok) ?? SqliteCode.Ok;
  }
  #hasStatements(connection: Connection): boolean {
    for (const statement of this.statements.values())
      if (statement.connection === connection) return true;
    return false;
  }
  /** Ends a use of the connection, which closes if the app asked for that meanwhile. */
  release(connection: Connection): number | Promise<number> {
    connection.running--;
    return connection.closed && !connection.running ? this.close(connection, true) : SqliteCode.Ok;
  }
  /** Keeps a connection open for `work`, during which the app may ask to close it. */
  async whileOpen(connection: Connection, work: () => Promise<number>): Promise<number> {
    connection.running++;
    try {
      return await work();
    } finally {
      await this.release(connection);
      const { saves } = this.databases,
        { kept } = connection;
      connection.kept = undefined;
      await (saves.store() ?? kept ?? saves.retry());
    }
  }
}
