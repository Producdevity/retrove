import { settle } from "./busy";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";

interface Prepared {
  readonly code: number;
  /** 0 for a comment or white space. */
  readonly stmt: number;
  /** Where the rest of the script begins. */
  readonly next: number;
}
/** Compiles the first statement of a script in SQLite's memory. */
export async function prepareNext(
  objects: SqliteObjects,
  connection: Connection,
  sql: number,
): Promise<Prepared> {
  const { engine } = objects;
  let stmt = 0,
    next = sql;
  const code = await settle(objects, connection, () =>
    engine.withPointer((slot) =>
      engine.withPointer((tail) => {
        const result = engine.number("sqlite3_prepare_v2", connection.db, sql, -1, slot, tail);
        [stmt, next] = [engine.word(slot), engine.word(tail)];
        return result;
      }),
    ),
  );
  return { code, stmt, next };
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
    code = settle(objects, connection, () => engine.number("sqlite3_step", stmt));
  // A transaction may write to the file before its commit, so what came before is copied now.
  if (code === SqliteCode.Done && outside && inTransaction()) objects.keep(connection);
  return code;
}
