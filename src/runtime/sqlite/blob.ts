import type { GuestArguments } from "../ios/objc/host";
import { settle } from "./busy";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode, TRANSIENT, type SqliteEngine } from "./engine";
import { int64 } from "./numbers";
import type { SqliteImports } from "./statements";
import { ValueType } from "./values";

const Arg = {
  First: 0,
  Second: 1,
  Third: 2,
  Fourth: 3,
  Fifth: 4,
  Sixth: 5,
  Seventh: 6,
  Eighth: 7,
} as const;
const Parameter = { Row: 1, Value: 2 } as const;
const READ_ONLY = 8;
const WRITE_FLAG = 1;
const MAIN = "main";
const TEXT = new TextDecoder();

interface Blob {
  readonly handle: number;
  readonly connection: Connection;
  readonly location: string;
  readonly column: string;
  readonly writable: boolean;
  rowid: bigint;
  size: number;
}
interface Row {
  readonly type: number;
  readonly bytes: Uint8Array;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Prepares `sql`, lets `bind` fill it, steps once and hands the statement to `read`. */
function run<T>(
  engine: SqliteEngine,
  connection: Connection,
  sql: string,
  bind: (stmt: number) => void,
  read: (stmt: number, code: number) => T,
): T {
  const text = engine.copyString(new TextEncoder().encode(sql));
  try {
    return engine.withPointer((slot) => {
      const code = engine.number("sqlite3_prepare_v2", connection.db, text, -1, slot, 0);
      const stmt = engine.word(slot);
      if (code !== SqliteCode.Ok || !stmt) return read(0, code);
      try {
        bind(stmt);
        return read(stmt, engine.number("sqlite3_step", stmt));
      } finally {
        engine.number("sqlite3_finalize", stmt);
      }
    });
  } finally {
    engine.free(text);
  }
}

function fail(engine: SqliteEngine, connection: Connection, message: string): number {
  const copy = engine.copyString(new TextEncoder().encode(message));
  engine.run("sqlite3_set_errmsg", connection.db, SqliteCode.Error, copy);
  engine.free(copy);
  return SqliteCode.Error;
}

/** The blob column's current value in its row, or the SQLite code when there is no such row. */
function fetch(
  engine: SqliteEngine,
  connection: Connection,
  location: string,
  column: string,
  rowid: bigint,
): Row | number {
  return run(
    engine,
    connection,
    `SELECT ${column} FROM ${location} WHERE rowid=?1`,
    (stmt) => void engine.number("sqlite3_bind_int64", stmt, Parameter.Row, rowid),
    (stmt, code) => {
      if (code !== SqliteCode.Row) return code === SqliteCode.Done ? SqliteCode.Error : code;
      const type = engine.number("sqlite3_column_type", stmt, 0);
      const pointer = engine.number("sqlite3_column_blob", stmt, 0);
      const length = engine.number("sqlite3_column_bytes", stmt, 0);
      return { type, bytes: pointer ? engine.read(pointer, length) : new Uint8Array() };
    },
  );
}

function update(engine: SqliteEngine, blob: Blob, row: Row): number {
  const copy = engine.allocate(row.bytes.length);
  engine.write(copy, row.bytes);
  try {
    return run(
      engine,
      blob.connection,
      `UPDATE ${blob.location} SET ${blob.column}=?2 WHERE rowid=?1`,
      (stmt) => {
        engine.number("sqlite3_bind_int64", stmt, Parameter.Row, blob.rowid);
        const name = row.type === ValueType.Text ? "sqlite3_bind_text" : "sqlite3_bind_blob";
        engine.number(name, stmt, Parameter.Value, copy, row.bytes.length, TRANSIENT);
      },
      (_stmt, code) => (code === SqliteCode.Done ? SqliteCode.Ok : code),
    );
  } finally {
    engine.free(copy);
  }
}

/** Incremental blob I/O, emulated with SELECT and UPDATE on the row. */
export function blobImports(ready: () => SqliteObjects): SqliteImports {
  const blobs = new Map<number, Blob>();
  return { ...blobOpen(ready, blobs), ...blobAccess(ready, blobs) };
}

function blobOpen(ready: () => SqliteObjects, blobs: Map<number, Blob>): SqliteImports {
  return {
    _sqlite3_blob_open: (a) => {
      const objects = ready(),
        { engine, host } = objects;
      const connection = objects.connection(a(Arg.First));
      const output = a(Arg.Eighth);
      if (output) host.write(output, 0);
      if (!connection) return SqliteCode.Misuse;
      const text = (pointer: number) => TEXT.decode(host.cString(pointer));
      const location = `${quote(text(a(Arg.Second)) || MAIN)}.${quote(text(a(Arg.Third)))}`;
      const column = quote(text(a(Arg.Fourth)));
      const rowid = int64(a(Arg.Fifth), a(Arg.Sixth));
      const row = fetch(engine, connection, location, column, rowid);
      if (typeof row === "number")
        return row === SqliteCode.Error ? fail(engine, connection, "no such rowid") : row;
      if (row.type !== ValueType.Text && row.type !== ValueType.Blob)
        return fail(
          engine,
          connection,
          "cannot open value of type " + (row.type === ValueType.Null ? "null" : "number"),
        );
      const handle = host.allocate(1);
      const writable = (a(Arg.Seventh) & WRITE_FLAG) !== 0;
      blobs.set(handle, {
        handle,
        connection,
        location,
        column,
        writable,
        rowid,
        size: row.bytes.length,
      });
      if (output) host.write(output, handle);
      return SqliteCode.Ok;
    },
  };
}

function blobAccess(ready: () => SqliteObjects, blobs: Map<number, Blob>): SqliteImports {
  const withBlob =
    (use: (blob: Blob, objects: SqliteObjects, a: GuestArguments) => number | Promise<number>) =>
    (a: GuestArguments) => {
      const blob = blobs.get(a(Arg.First));
      return blob ? use(blob, ready(), a) : SqliteCode.Misuse;
    };
  const rowOf = (blob: Blob, { engine }: SqliteObjects) =>
    fetch(engine, blob.connection, blob.location, blob.column, blob.rowid);
  const outside = (blob: Blob, length: number, offset: number) =>
    length < 0 || offset < 0 || offset + length > blob.size;
  return {
    _sqlite3_blob_bytes: withBlob((blob) => blob.size),
    _sqlite3_blob_read: withBlob((blob, objects, a) => {
      const [length, offset] = [a(Arg.Third) | 0, a(Arg.Fourth) | 0];
      if (outside(blob, length, offset))
        return fail(objects.engine, blob.connection, "blob offset out of range");
      const row = rowOf(blob, objects);
      if (typeof row === "number") return fail(objects.engine, blob.connection, "blob row is gone");
      objects.host.writeBytes(a(Arg.Second), row.bytes.subarray(offset, offset + length));
      return SqliteCode.Ok;
    }),
    _sqlite3_blob_write: withBlob(async (blob, objects, a) => {
      const [length, offset] = [a(Arg.Third) | 0, a(Arg.Fourth) | 0];
      if (!blob.writable) return READ_ONLY;
      if (outside(blob, length, offset))
        return fail(objects.engine, blob.connection, "blob offset out of range");
      const row = rowOf(blob, objects);
      if (typeof row === "number") return fail(objects.engine, blob.connection, "blob row is gone");
      const bytes = row.bytes.slice();
      bytes.set(objects.host.readBytes(a(Arg.Second), length), offset);
      const code = await settle(objects, {
        connection: blob.connection,
        attempt: () => update(objects.engine, blob, { type: row.type, bytes }),
      });
      return objects.saved(code);
    }),
    _sqlite3_blob_reopen: withBlob((blob, objects, a) => {
      const rowid = int64(a(Arg.Second), a(Arg.Third));
      const row = fetch(objects.engine, blob.connection, blob.location, blob.column, rowid);
      if (typeof row === "number") return fail(objects.engine, blob.connection, "no such rowid");
      blob.rowid = rowid;
      blob.size = row.bytes.length;
      return SqliteCode.Ok;
    }),
    _sqlite3_blob_close: (a) => {
      const blob = blobs.get(a(Arg.First));
      if (blob) {
        blobs.delete(blob.handle);
        ready().host.free(blob.handle);
      }
      return SqliteCode.Ok;
    },
  };
}
