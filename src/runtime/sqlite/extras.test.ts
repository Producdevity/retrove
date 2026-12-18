import { describe, expect, it } from "vite-plus/test";
import { guest } from "./test-host";

const Code = { Ok: 0, Error: 1, ReadOnly: 8, Row: 100, Done: 101 } as const;
const TRANSIENT = 0xffffffff;
const NOT_FOUND = 12;

describe("statement variants", () => {
  it("round-trips UTF-16 text and exposes column metadata", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT)");
    const insert = await g.prepare(db, "INSERT INTO notes(body) VALUES (:body)");
    expect(g.string(Number(await g.call("_sqlite3_bind_parameter_name", insert, 1)))).toBe(":body");
    expect(await g.call("_sqlite3_bind_text16", insert, 1, g.wide("héllo"), -1, TRANSIENT)).toBe(
      Code.Ok,
    );
    expect(await g.call("_sqlite3_step", insert)).toBe(Code.Done);
    const select = await g.prepare(db, "SELECT body, id FROM notes");
    await g.call("_sqlite3_step", select);
    const wide = Number(await g.call("_sqlite3_column_text16", select, 0));
    expect(
      String.fromCharCode(...[0, 1, 2, 3, 4].map((i) => g.view.getUint16(wide + i * 2, true))),
    ).toBe("héllo");
    expect(await g.call("_sqlite3_column_bytes16", select, 0)).toBe(10);
    expect(g.string(Number(await g.call("_sqlite3_column_table_name", select, 0)))).toBe("notes");
    expect(g.string(Number(await g.call("_sqlite3_column_origin_name", select, 1)))).toBe("id");
    expect(g.string(Number(await g.call("_sqlite3_column_database_name", select, 0)))).toBe("main");
    expect(g.string(Number(await g.call("_sqlite3_sql", select)))).toBe(
      "SELECT body, id FROM notes",
    );
    expect(await g.call("_sqlite3_stmt_readonly", select)).toBe(1);
  });

  it("binds a column value to another statement and prepares UTF-16 SQL", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE a(v); CREATE TABLE b(v); INSERT INTO a VALUES (41.5)");
    const read = await g.prepare(db, "SELECT v FROM a");
    await g.call("_sqlite3_step", read);
    const slot = g.allocate(4);
    const sql = g.wide("INSERT INTO b VALUES (?)");
    const tail = g.allocate(4);
    expect(await g.call("_sqlite3_prepare16_v2", db, sql, -1, slot, tail)).toBe(Code.Ok);
    const write = g.word(slot);
    expect(g.word(tail)).toBe(sql + 24 * 2);
    const value = await g.call("_sqlite3_column_value", read, 0);
    expect(await g.call("_sqlite3_bind_value", write, 1, Number(value))).toBe(Code.Ok);
    await g.call("_sqlite3_step", write);
    expect((await g.scalar(db, "SELECT v FROM b")).text).toBe("41.5");
  });

  it("lists a connection's open statements and maps them back to it", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const first = await g.prepare(db, "SELECT 1");
    const second = await g.prepare(db, "SELECT 2");
    expect(await g.call("_sqlite3_next_stmt", db, 0)).toBe(first);
    expect(await g.call("_sqlite3_next_stmt", db, first)).toBe(second);
    expect(await g.call("_sqlite3_next_stmt", db, second)).toBe(0);
    expect(await g.call("_sqlite3_db_handle", first)).toBe(db);
  });
});

describe("blob I/O", () => {
  it("reads and writes a blob in place", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE f(data BLOB); INSERT INTO f VALUES (x'01020304')");
    const slot = g.allocate(4);
    const open = (flags: number) =>
      g.call(
        "_sqlite3_blob_open",
        db,
        g.text("main"),
        g.text("f"),
        g.text("data"),
        1,
        0,
        flags,
        slot,
      );
    expect(await open(1)).toBe(Code.Ok);
    const blob = g.word(slot);
    expect(await g.call("_sqlite3_blob_bytes", blob)).toBe(4);
    await g.call("_sqlite3_blob_write", blob, g.blob([9, 9]), 2, 1);
    const out = g.allocate(4);
    await g.call("_sqlite3_blob_read", blob, out, 4, 0);
    expect([...g.memory.slice(out, out + 4)]).toEqual([1, 9, 9, 4]);
    expect(await g.call("_sqlite3_blob_read", blob, out, 5, 0)).toBe(Code.Error);
    await g.call("_sqlite3_blob_close", blob);
    expect(await open(0)).toBe(Code.Ok);
    expect(await g.call("_sqlite3_blob_write", g.word(slot), g.blob([1]), 1, 0)).toBe(
      Code.ReadOnly,
    );
  });

  it("refuses a row or column that is not there", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE f(data BLOB, n INTEGER); INSERT INTO f VALUES (x'00', 5)");
    const slot = g.allocate(4);
    const open = (column: string, row: number) =>
      g.call(
        "_sqlite3_blob_open",
        db,
        g.text("main"),
        g.text("f"),
        g.text(column),
        row,
        0,
        0,
        slot,
      );
    expect(await open("data", 9)).toBe(Code.Error);
    expect(g.string(Number(await g.call("_sqlite3_errmsg", db)))).toContain("no such rowid");
    expect(await open("n", 1)).toBe(Code.Error);
    expect(g.word(slot)).toBe(0);
  });
});

describe("backup and tables", () => {
  it("copies a database and persists the destination", async () => {
    const files = new Map<string, Uint8Array>();
    const g = guest(files);
    const source = await g.open();
    await g.exec(source, "CREATE TABLE s(v); INSERT INTO s VALUES (7)");
    const destination = await g.open("/Documents/copy.db");
    const backup = Number(
      await g.call("_sqlite3_backup_init", destination, g.text("main"), source, g.text("main")),
    );
    expect(backup).not.toBe(0);
    expect(await g.call("_sqlite3_backup_step", backup, -1)).toBe(Code.Done);
    expect(Number(await g.call("_sqlite3_backup_pagecount", backup))).toBeGreaterThan(0);
    expect(await g.call("_sqlite3_backup_remaining", backup)).toBe(0);
    expect(await g.call("_sqlite3_backup_finish", backup)).toBe(Code.Ok);
    expect((await g.scalar(destination, "SELECT v FROM s")).integer).toBe(7);
    expect(files.get("/Documents/copy.db")?.length).toBeGreaterThan(0);
  });

  it("refuses a backup of a database onto itself", async () => {
    const g = guest(new Map());
    const db = await g.open();
    expect(await g.call("_sqlite3_backup_init", db, g.text("main"), db, g.text("main"))).toBe(0);
    expect(g.string(Number(await g.call("_sqlite3_errmsg", db)))).toContain("distinct");
  });

  it("returns rows from get_table until free_table", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE t(a, b); INSERT INTO t VALUES (1, 'x'), (2, NULL)");
    const [result, rows, columns] = [g.allocate(4), g.allocate(4), g.allocate(4)];
    expect(
      await g.call(
        "_sqlite3_get_table",
        db,
        g.text("SELECT a, b FROM t"),
        result,
        rows,
        columns,
        0,
      ),
    ).toBe(Code.Ok);
    const table = g.word(result);
    expect([g.word(rows), g.word(columns)]).toEqual([2, 2]);
    const cell = (index: number) =>
      g.word(table + index * 4) ? g.string(g.word(table + index * 4)) : null;
    expect([0, 1, 2, 3, 4, 5].map(cell)).toEqual(["a", "b", "1", "x", "2", null]);
    await g.call("_sqlite3_free_table", table);
    expect(g.freed).toContain(table - 4);
  });
});

describe("utilities", () => {
  it("formats with SQLite's quoting conversions", async () => {
    const g = guest(new Map());
    const out = Number(
      await g.call(
        "_sqlite3_mprintf",
        g.text("%d|%s|%q|%Q|%Q|%lld"),
        42,
        g.text("hi"),
        g.text("it's"),
        g.text("a'b"),
        0,
        5,
        0,
      ),
    );
    expect(g.string(out)).toBe("42|hi|it''s|'a''b'|NULL|5");
    const buffer = g.allocate(8);
    await g.call("_sqlite3_snprintf", 6, buffer, g.text("%s"), g.text("truncated"));
    expect(g.string(buffer)).toBe("trunc");
  });

  it("delivers sqlite3_log messages to the configured callback", async () => {
    const g = guest(new Map());
    const messages: string[] = [];
    g.functions.set(0x9000, ([argument = 0, code = 0, message = 0]) => {
      messages.push(`${argument}:${code}:${g.string(message)}`);
      return 0;
    });
    await g.call("_sqlite3_config", 16, 0x9000, 3);
    await g.call("_sqlite3_log", 11, g.text("bad %s"), g.text("page"));
    expect(messages).toEqual(["3:11:bad page"]);
  });

  it("answers the small global queries", async () => {
    const g = guest(new Map());
    const db = await g.open("/Documents/q.db");
    expect(await g.call("_sqlite3_complete", g.text("SELECT 1;"))).toBe(1);
    expect(await g.call("_sqlite3_complete", g.text("SELECT 1"))).toBe(0);
    expect(Number(await g.call("_sqlite3_stricmp", g.text("Hello"), g.text("hELLO")))).toBe(0);
    expect(Number(await g.call("_sqlite3_strnicmp", g.text("abcd"), g.text("ABCE"), 3))).toBe(0);
    expect(g.string(Number(await g.call("_sqlite3_db_filename", db, g.text("main"))))).toBe(
      "/Documents/q.db",
    );
    expect(await g.call("_sqlite3_file_control", db, 0, 1, 0)).toBe(NOT_FOUND);
    expect(Number(await g.call("_sqlite3_limit", db, 0, -1))).toBeGreaterThan(0);
    expect(await g.call("_sqlite3_compileoption_used", g.text("ENABLE_COLUMN_METADATA"))).toBe(1);
    expect(Number(await g.call("_sqlite3_memory_used"))).toBeGreaterThan(0);
    const bytes = g.allocate(8);
    await g.call("_sqlite3_randomness", 8, bytes);
    expect(g.string(Number(await g.call("_sqlite3_sourceid")))).not.toBe("");
  });
});
