import { describe, expect, it } from "vite-plus/test";
import { guest } from "./test-host";

const Code = { Ok: 0, Busy: 5, ReadOnly: 8, CannotOpen: 14, Row: 100, Done: 101 } as const;

describe("libsqlite3", () => {
  it("stays open while a callback of sqlite3_exec asks to close it", async () => {
    const memory = guest(new Map());
    const db = await memory.open();
    const closing: Promise<unknown>[] = [];
    memory.functions.set(0x9000, () => {
      closing.push(memory.call("_sqlite3_close", db));
      return 0;
    });
    const sql = memory.text("SELECT 1 UNION SELECT 2");
    expect(await memory.call("_sqlite3_exec", db, sql, 0x9000, 0, 0)).toBe(Code.Ok);
    expect(await Promise.all(closing)).toEqual([Code.Busy, Code.Busy]);
    expect(await memory.call("_sqlite3_close", db)).toBe(Code.Ok);
  });
  it("stores rows in the guest file and reads them back after reopening", async () => {
    const files = new Map<string, Uint8Array>();
    const first = guest(files);
    const slot = first.allocate(4);
    expect(await first.call("_sqlite3_open", first.text("/Documents/scores.db"), slot)).toBe(
      Code.Ok,
    );
    const db = first.view.getUint32(slot, true);
    expect(
      await first.call(
        "_sqlite3_exec",
        db,
        first.text("CREATE TABLE s(name TEXT, score INTEGER)"),
        0,
        0,
        0,
      ),
    ).toBe(Code.Ok);
    const statement = first.allocate(4);
    expect(
      await first.call(
        "_sqlite3_prepare_v2",
        db,
        first.text("INSERT INTO s VALUES(?, ?)"),
        -1,
        statement,
        0,
      ),
    ).toBe(Code.Ok);
    const insert = first.view.getUint32(statement, true);
    await first.call("_sqlite3_bind_text", insert, 1, first.text("ada"), -1, 0xffffffff);
    await first.call("_sqlite3_bind_int64", insert, 2, 0x1_0000, 1);
    expect(await first.call("_sqlite3_step", insert)).toBe(Code.Done);
    await first.call("_sqlite3_finalize", insert);
    expect(files.get("/Documents/scores.db")?.length).toBeGreaterThan(0);
    await first.call("_sqlite3_close", db);

    const second = guest(files);
    const reopened = second.allocate(4);
    await second.call("_sqlite3_open", second.text("/Documents/scores.db"), reopened);
    const handle = second.view.getUint32(reopened, true);
    const query = second.allocate(4);
    await second.call(
      "_sqlite3_prepare_v2",
      handle,
      second.text("SELECT name, score FROM s"),
      -1,
      query,
      0,
    );
    const select = second.view.getUint32(query, true);
    expect(await second.call("_sqlite3_step", select)).toBe(Code.Row);
    expect(second.string(Number(await second.call("_sqlite3_column_text", select, 0)))).toBe("ada");
    expect(await second.call("_sqlite3_column_int64", select, 1)).toBe(0x1_0001_0000n);
    expect(second.string(Number(await second.call("_sqlite3_column_name", select, 1)))).toBe(
      "score",
    );
    expect(await second.call("_sqlite3_step", select)).toBe(Code.Done);
  });
  it("saves again after a write that failed", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files),
      db = await memory.open(path);
    await memory.exec(db, "CREATE TABLE scores (score INTEGER); INSERT INTO scores VALUES (1)");
    const stored = files.get(path);
    memory.disk.full = true;
    await expect(memory.exec(db, "INSERT INTO scores VALUES (2)")).rejects.toThrow("full");
    expect(files.get(path)).toBe(stored);
    memory.disk.full = false;
    await memory.exec(db, "SELECT 1");
    const reopened = guest(files),
      count = await reopened.scalar(await reopened.open(path), "SELECT count(*) FROM scores");
    expect(count.integer).toBe(2);
  });
  it("saves tables and versions that no row changed", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files),
      db = await memory.open(path);
    await memory.exec(db, "CREATE TABLE scores (score INTEGER)");
    await memory.exec(db, "PRAGMA user_version = 7");
    const reopened = guest(files),
      again = await reopened.open(path);
    expect((await reopened.scalar(again, "PRAGMA user_version")).integer).toBe(7);
    expect((await reopened.scalar(again, "SELECT count(*) FROM scores")).integer).toBe(0);
  });
  it("writes nothing for reads, and one image for calls that overlap a save", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files),
      db = await memory.open(path);
    await memory.exec(db, "CREATE TABLE scores (score INTEGER)");
    const writes = memory.disk.writes,
      select = await memory.prepare(db, "SELECT * FROM scores");
    await memory.call("_sqlite3_step", select);
    await memory.exec(db, "UPDATE scores SET score = 2; BEGIN IMMEDIATE; COMMIT");
    await memory.exec(db, "CREATE TABLE IF NOT EXISTS scores (score INTEGER)");
    expect(memory.disk.writes).toBe(writes);
    const insert = await memory.prepare(db, "INSERT INTO scores VALUES (1)");
    await Promise.all([
      memory.call("_sqlite3_step", insert),
      memory.call("_sqlite3_finalize", select),
    ]);
    expect(memory.disk.writes).toBe(writes + 1);
    const reopened = guest(files);
    await reopened.scalar(await reopened.open(path), "SELECT * FROM scores");
    expect(reopened.disk.writes).toBe(0);
  });
  it("keeps another connection's rows when only the schema changes", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files),
      first = await memory.open(path);
    await memory.exec(first, "CREATE TABLE s (n)");
    const second = await memory.open(path);
    await memory.exec(first, "INSERT INTO s VALUES (1), (2)");
    await memory.exec(second, "PRAGMA user_version = 5; CREATE INDEX i ON s (n); VACUUM; ANALYZE");
    const reopened = guest(files);
    const count = await reopened.scalar(await reopened.open(path), "SELECT count(*) FROM s");
    expect(count.integer).toBe(2);
  });
  it("answers read-only for a database it cannot write", async () => {
    const path = "/App.app/levels.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files);
    await memory.exec(await memory.open(path), "CREATE TABLE s (n); INSERT INTO s VALUES (1)");
    const stored = files.get(path);
    memory.disk.readOnly = true;
    const db = await memory.open(path);
    expect(await memory.exec(db, "CREATE TABLE IF NOT EXISTS s (n)")).toBe(Code.Ok);
    expect(await memory.exec(db, "INSERT INTO s VALUES (2)")).toBe(Code.ReadOnly);
    expect((await memory.scalar(db, "SELECT count(*) FROM s")).integer).toBe(1);
    expect(files.get(path)).toBe(stored);
    const slot = memory.allocate(4);
    expect(await memory.call("_sqlite3_open", memory.text("/Missing/new.db"), slot)).toBe(
      Code.CannotOpen,
    );
  });
  it("saves what a script committed before its failing statement", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files),
      db = await memory.open(path);
    expect(await memory.exec(db, "CREATE TABLE s (n); INSERT INTO s VALUES (1); OOPS")).toBe(1);
    const insert = await memory.prepare(db, "INSERT INTO s VALUES (2) RETURNING n");
    expect(await memory.call("_sqlite3_step", insert)).toBe(Code.Row);
    await memory.call("_sqlite3_reset", insert);
    const reopened = guest(files);
    const count = await reopened.scalar(await reopened.open(path), "SELECT count(*) FROM s");
    expect(count.integer).toBe(2);
  });
  it("fails to open a file it cannot read, and leaves it alone", async () => {
    const path = "/Documents/game.db",
      stored = Uint8Array.of(1, 2, 3),
      files = new Map([[path, stored]]),
      memory = guest(files);
    memory.disk.unreadable = true;
    const slot = memory.allocate(4);
    expect(await memory.call("_sqlite3_open", memory.text(path), slot)).toBe(Code.CannotOpen);
    await memory.exec(memory.word(slot), "CREATE TABLE scores (score INTEGER)");
    expect(files.get(path)).toBe(stored);
  });
  it("opens a database that was last used with a write-ahead log", async () => {
    const path = "/Documents/game.db",
      files = new Map<string, Uint8Array>(),
      memory = guest(files);
    await memory.exec(await memory.open(path), "CREATE TABLE s (n); INSERT INTO s VALUES (42)");
    files.get(path)?.fill(2, 18, 20);
    const logged = guest(files),
      db = await logged.open(path);
    expect((await logged.scalar(db, "SELECT n FROM s")).integer).toBe(42);
    expect(await logged.exec(db, "INSERT INTO s VALUES (43)")).toBe(Code.Ok);
  });
  it("reports errors and runs exec callbacks per row", async () => {
    const memory = guest(new Map());
    const slot = memory.allocate(4);
    await memory.call("_sqlite3_open", memory.text(":memory:"), slot);
    const db = memory.view.getUint32(slot, true);
    const error = memory.allocate(4);
    expect(
      await memory.call("_sqlite3_exec", db, memory.text("SELECT * FROM missing"), 0, 0, error),
    ).toBe(1);
    expect(memory.string(memory.view.getUint32(error, true))).toContain("no such table");
    await memory.call("_sqlite3_exec", db, memory.text("SELECT 1 AS one; SELECT 2"), 0x4000, 7, 0);
    expect(memory.callbacks.map((args) => args.slice(0, 2))).toEqual([
      [7, 1],
      [7, 1],
    ]);
  });
  it("logs a failed prepare and treats the NULL statement like SQLite does", async () => {
    const memory = guest(new Map());
    const slot = memory.allocate(4);
    await memory.call("_sqlite3_open", memory.text(":memory:"), slot);
    const db = memory.view.getUint32(slot, true);
    const output = memory.allocate(4);
    const sql = memory.text("SELECT * FROM missing");
    expect(await memory.call("_sqlite3_prepare_v2", db, sql, -1, output, 0)).toBe(1);
    const statement = memory.view.getUint32(output, true);
    expect(statement).toBe(0);
    expect(await memory.call("_sqlite3_column_count", statement)).toBe(0);
    expect(await memory.call("_sqlite3_column_name", statement, 0)).toBe(0);
    expect(await memory.call("_sqlite3_reset", statement)).toBe(Code.Ok);
    expect(await memory.call("_sqlite3_finalize", statement)).toBe(Code.Ok);
    expect(memory.warnings[0]?.details).toMatchObject({
      message: "no such table: missing",
      statement: "SELECT * FROM missing",
    });
  });
});
