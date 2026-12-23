import { OpenFlag, SqliteCode, TRANSIENT, type SqliteEngine } from "../../../sqlite/engine";
import { ValueType } from "../../../sqlite/values";

export type SqlValue = null | number | bigint | string | Uint8Array;
/** A failure SQLite reports. */
export class SqlError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
const MEMORY = ":memory:";
const MAIN = "main";
const ALL_PAGES = -1;
const MAX_STATEMENTS = 64;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A connection to a SQLite database, with statements kept for reuse. */
export class Database {
  readonly #statements = new Map<string, number>();
  constructor(
    private readonly engine: SqliteEngine,
    readonly db: number,
  ) {}
  /** A database of its own that begins as a copy of `image`. */
  static inMemory(engine: SqliteEngine, image: Uint8Array = new Uint8Array()): Database {
    const { code, db } = engine.open(encoder.encode(MEMORY), OpenFlag.ReadWrite | OpenFlag.Create),
      database = new Database(engine, db);
    database.#check(code);
    database.#check(engine.load(db, image));
    return database;
  }
  /** Replaces everything the database holds, as a change its other connections see. */
  replace(image: Uint8Array): void {
    const { engine } = this,
      source = Database.inMemory(engine, image);
    this.#finalize();
    try {
      const [own, other] = [this, source].flatMap((each) => each.all("PRAGMA page_size").flat());
      // A log cannot take pages of another size.
      if (own !== other) this.all("PRAGMA journal_mode = DELETE");
      engine.withBytes(encoder.encode(`${MAIN}\0`), (main) => {
        const backup = engine.number("sqlite3_backup_init", this.db, main, source.db, main);
        if (backup) {
          engine.number("sqlite3_backup_step", backup, ALL_PAGES);
          engine.number("sqlite3_backup_finish", backup);
        }
      });
      this.#check(engine.number("sqlite3_errcode", this.db));
    } finally {
      source.close();
    }
  }
  #check(code: number): void {
    if (code === SqliteCode.Ok || code === SqliteCode.Row || code === SqliteCode.Done) return;
    const message = this.engine.number("sqlite3_errmsg", this.db);
    throw new SqlError(code, decoder.decode(this.engine.cString(message)));
  }
  #prepare(sql: string): number {
    const known = this.#statements.get(sql);
    if (known) return known;
    if (this.#statements.size >= MAX_STATEMENTS) this.#finalize();
    const { engine } = this;
    const text = engine.copyString(encoder.encode(sql));
    try {
      const statement = engine.withPointer((slot) => {
        this.#check(engine.number("sqlite3_prepare_v2", this.db, text, -1, slot, 0));
        return engine.word(slot);
      });
      this.#statements.set(sql, statement);
      return statement;
    } finally {
      engine.free(text);
    }
  }
  #bind(statement: number, index: number, value: SqlValue): void {
    const { engine } = this;
    if (value === null) this.#check(engine.number("sqlite3_bind_null", statement, index));
    else if (typeof value === "bigint")
      this.#check(engine.number("sqlite3_bind_int64", statement, index, value));
    else if (typeof value === "number")
      this.#check(
        Number.isSafeInteger(value)
          ? engine.number("sqlite3_bind_int64", statement, index, BigInt(value))
          : engine.number("sqlite3_bind_double", statement, index, value),
      );
    else this.#bindBytes(statement, index, value);
  }
  #bindBytes(statement: number, index: number, value: string | Uint8Array): void {
    const { engine } = this;
    const bytes = typeof value === "string" ? encoder.encode(value) : value;
    const name = typeof value === "string" ? "sqlite3_bind_text" : "sqlite3_bind_blob";
    const copy = engine.copyString(bytes);
    try {
      this.#check(engine.number(name, statement, index, copy, bytes.length, TRANSIENT));
    } finally {
      engine.free(copy);
    }
  }
  #column(statement: number, index: number): SqlValue {
    const { engine } = this;
    switch (engine.number("sqlite3_column_type", statement, index)) {
      case ValueType.Integer: {
        const value = engine.bigint("sqlite3_column_int64", statement, index);
        const plain = Number(value);
        return Number.isSafeInteger(plain) ? plain : value;
      }
      case ValueType.Float:
        return engine.number("sqlite3_column_double", statement, index);
      case ValueType.Text:
        return decoder.decode(this.#bytes("sqlite3_column_text", statement, index));
      case ValueType.Blob:
        return this.#bytes("sqlite3_column_blob", statement, index);
      default:
        return null;
    }
  }
  #bytes(name: string, statement: number, index: number): Uint8Array {
    const pointer = this.engine.number(name, statement, index);
    const length = this.engine.number("sqlite3_column_bytes", statement, index);
    return pointer ? this.engine.read(pointer, length) : new Uint8Array();
  }
  /** Runs one statement and returns the rows it produces. */
  all(sql: string, values: readonly SqlValue[] = []): SqlValue[][] {
    const { engine } = this;
    const statement = this.#prepare(sql),
      rows: SqlValue[][] = [];
    try {
      values.forEach((value, index) => this.#bind(statement, index + 1, value));
      const count = engine.number("sqlite3_column_count", statement);
      for (;;) {
        const code = engine.number("sqlite3_step", statement);
        this.#check(code);
        if (code !== SqliteCode.Row) return rows;
        rows.push(Array.from({ length: count }, (_, index) => this.#column(statement, index)));
      }
    } finally {
      engine.number("sqlite3_reset", statement);
      engine.number("sqlite3_clear_bindings", statement);
    }
  }
  /** Runs `work` in a transaction that a failure takes back. */
  transaction(work: () => void): void {
    this.all("BEGIN IMMEDIATE");
    try {
      work();
      this.all("COMMIT");
    } catch (error) {
      this.all("ROLLBACK");
      throw error;
    }
  }
  /** The columns of every table. */
  tables(): Map<string, string[]> {
    const names = this.all("SELECT name FROM sqlite_master WHERE type = 'table'");
    return new Map(
      names.map(([name]) => {
        const table = String(name);
        return [table, this.all(`PRAGMA table_info("${table}")`).map((row) => String(row[1]))];
      }),
    );
  }
  image(): Uint8Array {
    return this.engine.save(this.db);
  }
  #finalize(): void {
    for (const statement of this.#statements.values())
      this.engine.number("sqlite3_finalize", statement);
    this.#statements.clear();
  }
  close(): void {
    this.#finalize();
    this.engine.number("sqlite3_close_v2", this.db);
  }
}
