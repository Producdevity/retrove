import { settle } from "./busy";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { pragma } from "./pragma";

const TEXT = new TextDecoder();
const TIMEOUT_PRAGMA = /busy_timeout/i;

export interface Prepared {
  readonly code: number;
  /** 0 for a comment or white space. */
  readonly stmt: number;
  /** Where the rest of the script begins. */
  readonly next: number;
}
/** Compiles the first statement at `sql` in SQLite's memory; `flags` are those of prepare_v3. */
export function compile(
  objects: SqliteObjects,
  connection: Connection,
  sql: number,
  flags?: number,
): Prepared {
  const { engine } = objects,
    { db, busy } = connection;
  const once = (): Prepared =>
    engine.withPointer((slot) =>
      engine.withPointer((tail) => {
        const code =
          flags === undefined
            ? engine.number("sqlite3_prepare_v2", db, sql, -1, slot, tail)
            : engine.number("sqlite3_prepare_v3", db, sql, -1, flags, slot, tail);
        return { code, stmt: engine.word(slot), next: engine.word(tail) };
      }),
    );
  const first = once(),
    { stmt, next } = first;
  // Every PRAGMA about the timeout answers with one column.
  if (!stmt || engine.number("sqlite3_column_count", stmt) !== 1) return first;
  if (!TIMEOUT_PRAGMA.test(TEXT.decode(engine.read(sql, next - sql)))) return first;
  // Compiling is what sets and reads it, so SQLite must know the app's number meanwhile.
  engine.number("sqlite3_finalize", stmt);
  if (busy.timeout) engine.number("sqlite3_busy_timeout", db, busy.timeout);
  const prepared = once(),
    [timeout = 0] = pragma(objects, connection, "busy_timeout", 1).row;
  if (timeout) objects.setBusyRule(connection, { handler: 0, argument: 0, timeout });
  else connection.busy = { ...connection.busy, timeout };
  return prepared;
}
export async function prepareNext(
  objects: SqliteObjects,
  connection: Connection,
  sql: number,
): Promise<Prepared> {
  let prepared: Prepared = { code: SqliteCode.Ok, stmt: 0, next: sql };
  const attempt = (): number => {
    prepared = compile(objects, connection, sql);
    return prepared.code;
  };
  const code = await settle(objects, { connection, attempt });
  return { ...prepared, code };
}
/** Steps a statement of a script, whose changes are stored when the script ends. */
export function stepNext(
  objects: SqliteObjects,
  connection: Connection,
  stmt: number,
): number | Promise<number> {
  const { engine } = objects,
    inTransaction = (): boolean => !engine.number("sqlite3_get_autocommit", connection.db);
  const outside = !inTransaction(),
    code = settle(objects, { connection, attempt: () => engine.number("sqlite3_step", stmt) });
  // A transaction may write to the file before its commit, so what came before is copied now.
  if (code === SqliteCode.Done && outside && inTransaction()) objects.keep(connection);
  return code;
}
