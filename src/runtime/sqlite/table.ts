import type { GuestArguments } from "../ios/objc/host";
import type { SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import type { SqliteImports } from "./statements";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;
const WORD = 4;

/** sqlite3_get_table: a guest array of C strings (names first, then rows) that free_table releases. */
export function tableImports(ready: () => SqliteObjects): SqliteImports {
  return {
    _sqlite3_get_table: (a) => getTable(ready(), a),
    _sqlite3_free_table: (a) => {
      const { host } = ready();
      const table = a(Arg.First);
      if (!table) return 0;
      const block = table - WORD;
      const count = host.read(block);
      for (let index = 0; index < count; index++) {
        const pointer = host.read(table + index * WORD);
        if (pointer) host.free(pointer);
      }
      host.free(block);
      return 0;
    },
  };
}

async function getTable(objects: SqliteObjects, a: GuestArguments): Promise<number> {
  const { engine, host } = objects;
  const [output, rowsOutput, columnsOutput, errorOutput] = [
    a(Arg.Third),
    a(Arg.Fourth),
    a(Arg.Fifth),
    a(Arg.Sixth),
  ];
  for (const pointer of [output, rowsOutput, columnsOutput, errorOutput])
    if (pointer) host.write(pointer, 0);
  const connection = objects.connection(a(Arg.First));
  if (!connection) return SqliteCode.Misuse;
  const cells: (number | undefined)[] = [];
  let columns = 0,
    rows = 0;
  const copy = (pointer: number) => (pointer ? objects.guestString(engine.cString(pointer)) : 0);
  const source = engine.copyString(host.cString(a(Arg.Second)));
  let code: number = SqliteCode.Ok;
  try {
    for (let sql = source; code === SqliteCode.Ok && engine.read(sql, 1)[0];) {
      const prepared = engine.withPointer((slot) =>
        engine.withPointer((tail) => ({
          code: engine.number("sqlite3_prepare_v2", connection.db, sql, -1, slot, tail),
          stmt: engine.word(slot),
          next: engine.word(tail),
        })),
      );
      code = prepared.code;
      sql = prepared.next;
      if (code !== SqliteCode.Ok || !prepared.stmt) continue;
      const width = engine.number("sqlite3_column_count", prepared.stmt);
      for (
        let step = engine.number("sqlite3_step", prepared.stmt);
        ;
        step = engine.number("sqlite3_step", prepared.stmt)
      ) {
        if (step !== SqliteCode.Row) {
          code = step === SqliteCode.Done ? SqliteCode.Ok : step;
          break;
        }
        if (!columns) {
          columns = width;
          for (let index = 0; index < width; index++)
            cells.push(copy(engine.number("sqlite3_column_name", prepared.stmt, index)));
        }
        if (width !== columns) {
          code = SqliteCode.Abort;
          break;
        }
        rows++;
        for (let index = 0; index < width; index++)
          cells.push(
            engine.number("sqlite3_column_type", prepared.stmt, index) === NULL_TYPE
              ? 0
              : copy(engine.number("sqlite3_column_text", prepared.stmt, index)),
          );
      }
      engine.number("sqlite3_finalize", prepared.stmt);
    }
  } finally {
    engine.free(source);
  }
  await objects.persist(connection);
  if (code !== SqliteCode.Ok) {
    for (const pointer of cells) if (pointer) host.free(pointer);
    if (errorOutput)
      host.write(
        errorOutput,
        objects.guestString(engine.cString(engine.number("sqlite3_errmsg", connection.db))),
      );
    return code;
  }
  const block = host.allocate((cells.length + 1) * WORD);
  host.write(block, cells.length);
  cells.forEach((pointer, index) => host.write(block + WORD + index * WORD, pointer ?? 0));
  host.write(output, block + WORD);
  if (rowsOutput) host.write(rowsOutput, rows);
  if (columnsOutput) host.write(columnsOutput, columns);
  return SqliteCode.Ok;
}
const NULL_TYPE = 5;
