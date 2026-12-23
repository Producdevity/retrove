import type { GuestArguments } from "../ios/objc/host";
import type { SqliteObjects, Statement } from "./connections";
import { SqliteCode, type SqliteEngine } from "./engine";
import { guestWideString } from "./guest-scope";
import { bindBuffer, type BindBuffer, type SqliteImports } from "./statements";
import { encodeUtf16, utf16Length, utf16ToUtf8 } from "./utf16";
import { ValueType, readValue, type SqlValue } from "./values";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5, Seventh: 6 } as const;
const Encoding = { Utf8: 1, Utf16Big: 3 } as const;
const TOO_BIG = 18;
const MAX_LENGTH = 0x7fffffff;
const TRANSIENT_DESTRUCTOR = 0xffffffff;
const NUL = 1;
const UNIT_BYTES = 2;
const POINTER_BYTES = 4;
const TEXT = new TextDecoder();

type Result = number | bigint | Promise<number | bigint>;
type Use = (statement: Statement, objects: SqliteObjects, a: GuestArguments) => Result;
type Source = (engine: SqliteEngine, statement: Statement, index: number) => number;

const withStatement =
  (ready: () => SqliteObjects, use: Use, missing = 0) =>
  (a: GuestArguments): Result => {
    const objects = ready(),
      statement = objects.statement(a(Arg.First));
    return statement ? use(statement, objects, a) : missing;
  };

/** Binds a plain value; shared by sqlite3_bind_value. */
function bindValue(engine: SqliteEngine, stmt: number, index: number, value: SqlValue): number {
  if (value.type === ValueType.Integer)
    return engine.number("sqlite3_bind_int64", stmt, index, value.integer);
  if (value.type === ValueType.Float)
    return engine.number("sqlite3_bind_double", stmt, index, value.real);
  if (value.type === ValueType.Null) return engine.number("sqlite3_bind_null", stmt, index);
  const copy = engine.allocate(value.bytes.length);
  engine.write(copy, value.bytes);
  const name = value.type === ValueType.Text ? "sqlite3_bind_text" : "sqlite3_bind_blob";
  const code = engine.number(name, stmt, index, copy, value.bytes.length, -1);
  engine.free(copy);
  return code;
}

/** Binds UTF-16 text by converting it to UTF-8 first. */
async function bindText16(
  objects: SqliteObjects,
  statement: Statement,
  a: GuestArguments,
  length: number,
  destructor: number,
  bigEndian: boolean,
): Promise<number> {
  const { host } = objects;
  const pointer = a(Arg.Third);
  const bytes = pointer
    ? host.readBytes(pointer, length < 0 ? utf16Length(host, pointer) : length)
    : new Uint8Array();
  const utf8 = utf16ToUtf8(bytes, bigEndian);
  const scratch = pointer ? host.allocate(utf8.length + NUL) : 0;
  if (scratch) host.writeBytes(scratch, utf8);
  const code = await bindBuffer(
    objects,
    statement,
    "sqlite3_bind_text",
    a(Arg.Second),
    scratch,
    utf8.length,
    0,
  );
  if (scratch) host.free(scratch);
  const release = destructor >>> 0;
  if (release && release !== TRANSIENT_DESTRUCTOR) await host.callGuest(release, [pointer]);
  return code;
}

function bindExtras(ready: () => SqliteObjects): SqliteImports {
  const bind64 = (name: BindBuffer, text: boolean) =>
    withStatement(
      ready,
      (statement, objects, a) => {
        if (a(Arg.Fifth) || a(Arg.Fourth) >>> 0 > MAX_LENGTH) return TOO_BIG;
        const encoding = text ? a(Arg.Seventh) : Encoding.Utf8;
        const length = a(Arg.Fourth);
        if (encoding === Encoding.Utf8)
          return bindBuffer(
            objects,
            statement,
            name,
            a(Arg.Second),
            a(Arg.Third),
            length,
            a(Arg.Sixth),
          );
        return bindText16(
          objects,
          statement,
          a,
          length,
          a(Arg.Sixth),
          encoding === Encoding.Utf16Big,
        );
      },
      SqliteCode.Misuse,
    );
  const direct = (use: Use) => withStatement(ready, use, SqliteCode.Misuse);
  return {
    _sqlite3_bind_blob64: bind64("sqlite3_bind_blob", false),
    _sqlite3_bind_text64: bind64("sqlite3_bind_text", true),
    _sqlite3_bind_text16: direct((statement, objects, a) =>
      bindText16(objects, statement, a, a(Arg.Fourth) | 0, a(Arg.Fifth), false),
    ),
    _sqlite3_bind_zeroblob: direct((statement, objects, a) =>
      objects.engine.number(
        "sqlite3_bind_zeroblob",
        statement.stmt,
        a(Arg.Second),
        a(Arg.Third) | 0,
      ),
    ),
    _sqlite3_bind_value: direct((statement, objects, a) =>
      bindValue(
        objects.engine,
        statement.stmt,
        a(Arg.Second),
        readValue(objects.engine, a(Arg.Third)),
      ),
    ),
  };
}

/** A cached guest copy of an engine string for a statement, freed with the statement. */
function named(ready: () => SqliteObjects, key: string, source: Source, wide = false) {
  return withStatement(ready, (statement, objects, a) => {
    const index = a(Arg.Second),
      cacheKey = `${key}:${index}`;
    const cached = statement.names.get(cacheKey);
    if (cached !== undefined) return cached;
    const pointer = source(objects.engine, statement, index);
    const bytes = pointer ? objects.engine.cString(pointer) : undefined;
    const copy = !bytes ? 0 : wide ? guestWideString(objects, bytes) : objects.guestString(bytes);
    statement.names.set(cacheKey, copy);
    return copy;
  });
}

function columnExtras(ready: () => SqliteObjects): SqliteImports {
  const text = (statement: Statement, objects: SqliteObjects, index: number) => {
    const { engine } = objects;
    const pointer = engine.number("sqlite3_column_text", statement.stmt, index);
    if (!pointer) return undefined;
    const length = engine.number("sqlite3_column_bytes", statement.stmt, index);
    return TEXT.decode(engine.read(pointer, length));
  };
  const call =
    (name: string): Source =>
    (engine, statement, index) =>
      engine.number(name, statement.stmt, index);
  const origin = (name: string, key: string) => ({
    [`_sqlite3_column_${name}`]: named(ready, key, call(`sqlite3_column_${name}`)),
    [`_sqlite3_column_${name}16`]: named(ready, `${key}16`, call(`sqlite3_column_${name}`), true),
  });
  return {
    _sqlite3_column_text16: withStatement(ready, (statement, objects, a) => {
      const value = text(statement, objects, a(Arg.Second));
      if (value === undefined) return 0;
      const copy = guestWideString(objects, new TextEncoder().encode(value));
      statement.row.push(copy);
      return copy;
    }),
    _sqlite3_column_bytes16: withStatement(
      ready,
      (statement, objects, a) => encodeUtf16(text(statement, objects, a(Arg.Second)) ?? "").length,
    ),
    _sqlite3_column_name16: named(ready, "name16", call("sqlite3_column_name"), true),
    _sqlite3_column_decltype16: named(ready, "decltype16", call("sqlite3_column_decltype"), true),
    ...origin("origin_name", "origin"),
    ...origin("table_name", "table"),
    ...origin("database_name", "database"),
    _sqlite3_column_value: withStatement(ready, (statement, objects, a) =>
      objects.engine.number("sqlite3_column_value", statement.stmt, a(Arg.Second)),
    ),
    _sqlite3_bind_parameter_name: named(ready, "parameter", call("sqlite3_bind_parameter_name")),
    _sqlite3_sql: named(ready, "sql", (engine, statement) =>
      engine.number("sqlite3_sql", statement.stmt),
    ),
  };
}

function statementInfo(ready: () => SqliteObjects): SqliteImports {
  const info = (name: string) =>
    withStatement(ready, (statement, objects) => objects.engine.number(name, statement.stmt));
  return {
    _sqlite3_stmt_readonly: info("sqlite3_stmt_readonly"),
    _sqlite3_stmt_busy: info("sqlite3_stmt_busy"),
    _sqlite3_stmt_status: withStatement(ready, (statement, objects, a) =>
      objects.engine.number("sqlite3_stmt_status", statement.stmt, a(Arg.Second), a(Arg.Third)),
    ),
    _sqlite3_expired: (a) => (ready().statement(a(Arg.First)) ? 0 : 1),
    _sqlite3_db_handle: withStatement(ready, (statement) => statement.connection.handle),
    _sqlite3_next_stmt: (a) => {
      const objects = ready();
      const connection = objects.connection(a(Arg.First));
      if (!connection) return 0;
      const owned = [...objects.statements.values()].filter((s) => s.connection === connection);
      const previous = a(Arg.Second);
      const after = previous ? owned.findIndex((s) => s.handle === previous) + 1 : 0;
      return owned[after]?.handle ?? 0;
    },
  };
}

/** UTF-16 SQL is converted to UTF-8, prepared by the regular path, and the tail mapped back. */
async function prepare16(
  ready: () => SqliteObjects,
  prepare: SqliteImports[string] | undefined,
  a: GuestArguments,
): Promise<number | bigint> {
  const { host } = ready();
  const sql = a(Arg.Second),
    limit = a(Arg.Third) | 0,
    output = a(Arg.Fifth);
  const raw = host.readBytes(sql, limit < 0 ? utf16Length(host, sql) : limit);
  const utf8 = utf16ToUtf8(raw);
  const buffer = host.allocate(utf8.length + NUL);
  host.writeBytes(buffer, utf8);
  host.writeBytes(buffer + utf8.length, new Uint8Array(NUL));
  const tailSlot = host.allocate(POINTER_BYTES);
  const forward = [a(Arg.First), buffer, utf8.length, a(Arg.Fourth), tailSlot];
  const prepared = await prepare?.((index) => forward[index] ?? 0),
    code = typeof prepared === "number" ? prepared : SqliteCode.Misuse;
  if (output) {
    const consumed = Math.max(0, host.read(tailSlot) - buffer);
    host.write(output, sql + TEXT.decode(utf8.subarray(0, consumed)).length * UNIT_BYTES);
  }
  host.free(tailSlot);
  host.free(buffer);
  return code;
}

/** UTF-16, 64-bit-length and metadata variants of the statement functions. */
export function statementExtras(ready: () => SqliteObjects, base: SqliteImports): SqliteImports {
  const prepare = (a: GuestArguments) => prepare16(ready, base._sqlite3_prepare_v2, a);
  return {
    ...bindExtras(ready),
    ...columnExtras(ready),
    ...statementInfo(ready),
    _sqlite3_prepare16: prepare,
    _sqlite3_prepare16_v2: prepare,
  };
}
