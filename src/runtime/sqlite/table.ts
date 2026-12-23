import type { GuestArguments } from "../ios/objc/host";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { prepareNext, stepNext } from "./scripts";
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

/** The text of the names and rows of a query; undefined stands for NULL. */
interface Cells {
  readonly texts: (number | undefined)[];
  columns: number;
  rows: number;
}
async function collect(
  objects: SqliteObjects,
  connection: Connection,
  stmt: number,
  cells: Cells,
): Promise<number> {
  const { engine } = objects,
    width = engine.number("sqlite3_column_count", stmt),
    text = (name: string, index: number): number | undefined => {
      const pointer = engine.number(name, stmt, index);
      return pointer ? objects.guestString(engine.cString(pointer)) : undefined;
    };
  for (;;) {
    const code = await stepNext(objects, connection, stmt);
    if (code !== SqliteCode.Row) return code === SqliteCode.Done ? SqliteCode.Ok : code;
    if (!cells.columns) {
      cells.columns = width;
      for (let index = 0; index < width; index++)
        cells.texts.push(text("sqlite3_column_name", index));
    }
    if (width !== cells.columns) return SqliteCode.Abort;
    cells.rows++;
    for (let index = 0; index < width; index++)
      cells.texts.push(text("sqlite3_column_text", index));
  }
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
  const cells: Cells = { texts: [], columns: 0, rows: 0 };
  const source = engine.copyString(host.cString(a(Arg.Second)));
  const fill = async (): Promise<number> => {
    for (let sql = source; engine.read(sql, 1)[0];) {
      const prepared = await prepareNext(objects, connection, sql);
      let { code } = prepared;
      sql = prepared.next;
      if (code === SqliteCode.Ok && prepared.stmt) {
        const { stmt } = prepared;
        code = await collect(objects, connection, stmt, cells).finally(() =>
          engine.number("sqlite3_finalize", stmt),
        );
      }
      if (code !== SqliteCode.Ok) {
        if (errorOutput) host.write(errorOutput, objects.errorText(connection));
        return code;
      }
    }
    return SqliteCode.Ok;
  };
  const code = await objects.whileOpen(connection, fill).finally(() => engine.free(source));
  if (code !== SqliteCode.Ok) {
    for (const pointer of cells.texts) if (pointer) host.free(pointer);
    return code;
  }
  const block = host.allocate((cells.texts.length + 1) * WORD);
  host.write(block, cells.texts.length);
  cells.texts.forEach((pointer, index) => host.write(block + WORD + index * WORD, pointer ?? 0));
  host.write(output, block + WORD);
  if (rowsOutput) host.write(rowsOutput, cells.rows);
  if (columnsOutput) host.write(columnsOutput, cells.columns);
  return SqliteCode.Ok;
}
