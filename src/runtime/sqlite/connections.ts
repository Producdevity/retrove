import { OpenFlag, SqliteCode, type SqliteEngine } from "./engine";
import { UnreadableFile } from "./guest-files";

const MEMORY = ":memory:";
const TEXT = new TextDecoder();
const SQL_PREVIEW = 160;
/** The part of SQLite's file header with the schema, user and application versions. */
const Versions = { Start: 40, End: 72 } as const;

/** Guest memory, files and calls the libsqlite3 bridge needs. */
export interface SqliteHost {
  read(pointer: number): number;
  write(pointer: number, value: number): void;
  readBytes(pointer: number, length: number): Uint8Array;
  writeBytes(pointer: number, bytes: Uint8Array): void;
  /** Bytes of a guest NUL-terminated string, without the terminator. */
  cString(pointer: number): Uint8Array;
  allocate(bytes: number): number;
  free(pointer: number): void;
  readFile(path: string): Promise<Uint8Array | undefined>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  /** Whether the file can be written, or created when there is none. */
  writable(path: string): Promise<boolean>;
  callGuest(implementation: number, args: readonly number[]): Promise<number>;
  /** Runs guest code to completion while SQLite, which cannot wait, is mid-call. */
  callGuestSync(implementation: number, args: readonly number[]): number;
  engine(): Promise<SqliteEngine>;
  warn(message: string, details: Record<string, unknown>): void;
}
interface SavedState {
  readonly commits: number;
  readonly rows: number;
  /** The header's schema, user and application versions. */
  readonly versions: string;
}
export interface Connection {
  readonly handle: number;
  readonly db: number;
  /** The guest file the database persists to; undefined for in-memory databases. */
  readonly path: string | undefined;
  /** What the latest save, under way or done, wrote; undefined when it failed. */
  saved: SavedState | undefined;
  saving: Promise<void> | undefined;
  /** The save of the file this connection has loaded or written. */
  revision: number;
  message: number;
  /** The sqlite3_exec calls under way, whose callbacks can wait. */
  running: number;
}
export interface Statement {
  readonly handle: number;
  readonly stmt: number;
  readonly connection: Connection;
  /** Guest copies of the current row's text and blobs, valid until the next step. */
  readonly row: number[];
  readonly names: Map<string, number>;
}

/** Guest handles for SQLite connections and statements, and database persistence. */
export class SqliteObjects {
  readonly connections = new Map<number, Connection>();
  readonly statements = new Map<number, Statement>();
  private readonly revisions = new Map<string, number>();
  constructor(
    readonly host: SqliteHost,
    readonly engine: SqliteEngine,
  ) {}
  /** A guest copy of `bytes` with a terminator, owned by the caller. */
  guestString(bytes: Uint8Array): number {
    const pointer = this.host.allocate(bytes.length + 1);
    this.host.writeBytes(pointer, bytes);
    this.host.writeBytes(pointer + bytes.length, new Uint8Array(1));
    return pointer;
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
  /** The bytes of a database file, undefined when there is none and null when it cannot be read. */
  private async stored(path: string): Promise<Uint8Array | null | undefined> {
    try {
      return await this.host.readFile(path);
    } catch (error) {
      if (!(error instanceof UnreadableFile)) throw error;
      this.host.warn("SQLite database is unreadable", { path, message: error.message });
      return null;
    }
  }
  async open(pathPointer: number, flags: number): Promise<{ code: number; handle: number }> {
    const name = pathPointer ? this.host.cString(pathPointer) : new Uint8Array();
    const path = TEXT.decode(name);
    const persistent = path !== "" && path !== MEMORY && !path.startsWith("file::memory:");
    const revision = this.revisions.get(path) ?? 0;
    const stored = persistent ? await this.stored(path) : undefined;
    const writable =
      (flags & OpenFlag.ReadWrite) !== 0 && (!persistent || (await this.host.writable(path)));
    // SQLite itself fails to open what is not there, with its own message.
    const creates = writable && (flags & OpenFlag.Create) !== 0;
    const fails = stored === null || (persistent && !stored && !creates);
    const opened = this.engine.open(
      fails ? name : new TextEncoder().encode(MEMORY),
      fails ? flags & ~OpenFlag.Create : OpenFlag.ReadWrite | OpenFlag.Create,
    );
    let code = opened.code;
    if (code === SqliteCode.Ok && stored) code = this.engine.load(opened.db, stored, !writable);
    const handle = this.host.allocate(1);
    this.connections.set(handle, {
      handle,
      db: opened.db,
      path: persistent && code === SqliteCode.Ok && writable ? path : undefined,
      saved: code === SqliteCode.Ok ? this.state(opened.db, stored ?? new Uint8Array()) : undefined,
      saving: undefined,
      revision,
      message: 0,
      running: 0,
    });
    return { code, handle };
  }
  private state(db: number, image: Uint8Array): SavedState {
    return {
      commits: this.engine.version(db),
      rows: this.engine.number("sqlite3_total_changes", db),
      versions: image.subarray(Versions.Start, Versions.End).join(),
    };
  }
  /** Whether the connection has committed something `persist` has not looked at. */
  uncollected({ path, db, saved }: Connection): boolean {
    if (!path || !this.engine.number("sqlite3_get_autocommit", db)) return false;
    return this.engine.version(db) !== saved?.commits;
  }
  /** Writes the database back to its guest file after committed changes. */
  async persist(connection: Connection): Promise<void> {
    const { path, saved } = connection;
    if (!path || !this.uncollected(connection)) return connection.saving;
    const image = this.engine.save(connection.db),
      state = this.state(connection.db, image),
      sameRows = state.rows === saved?.rows,
      revision = this.revisions.get(path) ?? 0;
    connection.saved = state;
    if (sameRows && state.versions === saved.versions) return connection.saving;
    if (sameRows && connection.revision !== revision) {
      this.host.warn("SQLite schema change not saved over another connection's save", { path });
      return connection.saving;
    }
    connection.revision = revision + 1;
    this.revisions.set(path, connection.revision);
    const saving = this.host.writeFile(path, image);
    connection.saving = saving;
    try {
      await saving;
    } catch (error) {
      if (connection.saving === saving) connection.saved = undefined;
      throw error;
    }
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
  async close(connection: Connection, deferred: boolean) {
    const pending =
      connection.running > 0 ||
      [...this.statements.values()].some((s) => s.connection === connection);
    if (!deferred && pending) return SqliteCode.Busy;
    if (connection.db) await this.persist(connection);
    const code = connection.db
      ? this.engine.number("sqlite3_close_v2", connection.db)
      : SqliteCode.Ok;
    if (code !== SqliteCode.Ok) return code;
    if (connection.message) this.host.free(connection.message);
    this.connections.delete(connection.handle);
    this.host.free(connection.handle);
    return code;
  }
}
