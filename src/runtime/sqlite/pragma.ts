import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";

const ENCODER = new TextEncoder();

/** Runs a PRAGMA and returns its code and the integers its row begins with. */
export function pragma(
  { engine }: SqliteObjects,
  { db }: Connection,
  sql: string,
  columns: number,
): { code: number; row: number[] } {
  return engine.withPointer((slot) => {
    const text = engine.copyString(ENCODER.encode(`PRAGMA ${sql}`)),
      prepared = engine.number("sqlite3_prepare_v2", db, text, -1, slot, 0);
    engine.free(text);
    const stmt = engine.word(slot);
    if (prepared !== SqliteCode.Ok) return { code: prepared, row: [] };
    const found = engine.number("sqlite3_step", stmt) === SqliteCode.Row;
    const row = Array.from({ length: found ? columns : 0 }, (_, column) =>
      engine.number("sqlite3_column_int", stmt, column),
    );
    return { code: engine.number("sqlite3_finalize", stmt), row };
  });
}
