import { describe, expect, it } from "vite-plus/test";
import { Code, count, number, opened, PATH, stored } from "./sharing-fixture";
import { guest } from "./test-host";

const FILL =
  "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<300) INSERT INTO s SELECT x, randomblob(500) FROM c";

describe("saving", () => {
  it("stores every change, whether or not it changed a row", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n INTEGER PRIMARY KEY AUTOINCREMENT, u UNIQUE)");
    await app.exec(first, "INSERT INTO s (u) VALUES (1); ANALYZE");
    const analyzed = files.get(PATH);
    await app.exec(first, "ANALYZE");
    expect(files.get(PATH)).not.toBe(analyzed);
    await app.exec(first, "INSERT OR IGNORE INTO s (u) VALUES (1)");
    const next = await number(app, first, "SELECT seq FROM sqlite_sequence");
    expect(await stored(files, "SELECT seq FROM sqlite_sequence")).toBe(next);
  });
  it("stores what a statement does after sqlite3_close_v2", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n)");
    const insert = await app.prepare(first, "INSERT INTO s VALUES (1)");
    expect(await app.call("_sqlite3_close_v2", first)).toBe(Code.Ok);
    expect(await app.call("_sqlite3_step", insert)).toBe(Code.Done);
    expect(await app.call("_sqlite3_finalize", insert)).toBe(Code.Ok);
    expect(await stored(files)).toBe(1);
  });
  it("leaves out a transaction that is still open", async () => {
    const { app, files, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n, b); PRAGMA cache_size=5");
    const fill =
      "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<300) INSERT INTO s SELECT x, randomblob(2000) FROM c";
    // The cache is too small, so the open transaction writes to the file.
    await app.exec(first, `INSERT INTO s VALUES (0, 0); BEGIN; ${fill}`);
    expect(await stored(files)).toBe(1);
    expect(await app.exec(second, "SELECT * FROM s")).toBe(Code.Busy);
    await app.exec(first, "ROLLBACK");
    expect([await count(app, second), await stored(files)]).toEqual([1, 1]);
  });
  it("holds a whole database wherever the app stops, and keeps it for who opens it", async () => {
    const { app, files, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1)");
    let go = (): void => undefined;
    app.disk.slow = () => new Promise((resolve) => (go = resolve));
    const saving = app.exec(first, "INSERT INTO s VALUES (2)");
    await new Promise((resolve) => setTimeout(resolve, 1));
    const closing = [first, second].map((db) => app.call("_sqlite3_close_v2", db));
    const reopening = app.open(PATH);
    expect(await stored(files)).toBe(1);
    expect(await count(app, await reopening)).toBe(2);
    app.disk.slow = async () => undefined;
    go();
    await Promise.all([saving, ...closing]);
    expect(await stored(files)).toBe(2);
  });
  it("takes in the log another program left", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n)");
    files.set(`${PATH}-wal`, Uint8Array.of(1, 2, 3));
    files.set(`${PATH}-shm`, Uint8Array.of(4));
    const later = guest(files),
      db = await later.open(PATH);
    expect(await count(later, db)).toBe(0);
    expect(files.has(`${PATH}-wal`)).toBe(true);
    await later.exec(db, "INSERT INTO s VALUES (1)");
    expect([...files.keys()]).toEqual([PATH]);
  });
  it("never stores part of a transaction because an earlier write failed", async () => {
    const { app, files, first, second } = await opened(),
      other = await app.open("/Documents/other.db");
    await app.exec(first, `CREATE TABLE s (n, b); CREATE INDEX i ON s(b); ${FILL}`);
    await app.exec(second, "PRAGMA cache_size=5");
    await app.exec(other, "CREATE TABLE s (n)");
    app.disk.full = true;
    await expect(app.exec(first, "INSERT INTO s VALUES (0, 0)")).rejects.toThrow("full");
    const update = await app.prepare(second, "UPDATE s SET b=randomblob(900)");
    await app.exec(second, "BEGIN");
    // The cache is too small, so the open transaction writes to the file.
    expect(await app.call("_sqlite3_step", update)).toBe(Code.Done);
    app.disk.full = false;
    await app.exec(other, "INSERT INTO s VALUES (1)");
    expect(await stored(files)).toBe(301);
    await app.exec(second, "ROLLBACK");
    expect(await stored(files, "SELECT max(length(b)) FROM s")).toBe(500);
  });
  it("tries a failed write again with the same contents", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, `CREATE TABLE s (n, b); PRAGMA cache_size=5; ${FILL}`);
    app.disk.full = true;
    await expect(app.exec(first, "INSERT INTO s VALUES (0, 0)")).rejects.toThrow("full");
    app.disk.full = false;
    await app.exec(first, "BEGIN; UPDATE s SET b=randomblob(900)");
    expect(await stored(files)).toBe(301);
    expect(await stored(files, "SELECT max(length(b)) FROM s")).toBe(500);
  });
  it("ends with every write that is under way, and starts none afterwards", async () => {
    const { app, files, first } = await opened(undefined, 1),
      other = await app.open("/Documents/other.db"),
      { saves } = app.databases;
    for (const db of [first, other]) await app.exec(db, "CREATE TABLE s (n)");
    app.disk.full = true;
    await expect(app.exec(first, "INSERT INTO s VALUES (1)")).rejects.toThrow("full");
    app.disk.full = false;
    await saves.close();
    expect(await stored(files)).toBe(1);

    const later = await opened(files, 1),
      second = await later.app.open("/Documents/other.db");
    let go = (): void => undefined;
    later.app.disk.slow = () => new Promise((resolve) => (go = resolve));
    const insert = "INSERT INTO s VALUES (2)",
      writes = [later.app.exec(later.first, insert)];
    await new Promise((resolve) => setTimeout(resolve, 1));
    writes.push(later.app.exec(second, insert));
    const closing = later.app.databases.saves.close();
    later.app.disk.slow = async () => undefined;
    go();
    await closing;
    expect(await stored(files)).toBe(2);
    expect(await stored(files, undefined, "/Documents/other.db")).toBe(1);
    await Promise.all(writes);
    const { writes: before } = later.app.disk;
    await later.app.exec(second, insert);
    expect(later.app.disk.writes).toBe(before);
  });
});
