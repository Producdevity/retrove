import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { Code, count, number, openAs, opened, OpenFlag, PATH, stored } from "./sharing-fixture";
import { guest } from "./test-host";

describe("connections to one database file", () => {
  it("see each other's commits, and save each once", async () => {
    const { app, files, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n)");
    const before = app.disk.writes;
    await app.exec(second, "INSERT INTO s VALUES (1)");
    await app.exec(first, "INSERT INTO s VALUES (2)");
    expect([await count(app, first), await count(app, second)]).toEqual([2, 2]);
    expect(app.disk.writes).toBe(before + 2);
    expect(await stored(files)).toBe(2);
  });
  it("read beside a writer until it commits, but do not write", async () => {
    const { app, files, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n); BEGIN IMMEDIATE; INSERT INTO s VALUES (1)");
    expect(await count(app, second)).toBe(0);
    expect(await app.exec(second, "INSERT INTO s VALUES (2)")).toBe(Code.Busy);
    expect(await app.exec(first, "COMMIT")).toBe(Code.Ok);
    expect(await app.exec(second, "INSERT INTO s VALUES (2)")).toBe(Code.Ok);
    expect(await stored(files)).toBe(2);
  });
  it("cannot commit while another one reads", async () => {
    const { app, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1), (2)");
    const select = await app.prepare(second, "SELECT n FROM s");
    expect(await app.call("_sqlite3_step", select)).toBe(Code.Row);
    expect(await app.exec(first, "INSERT INTO s VALUES (3)")).toBe(Code.Busy);
    await app.call("_sqlite3_reset", select);
    expect(await app.exec(first, "INSERT INTO s VALUES (3)")).toBe(Code.Ok);
  });
  it("close in either order", async () => {
    for (const closesFirst of [0, 1]) {
      const { app, files, first, second } = await opened();
      const order = closesFirst ? [second, first] : [first, second];
      await app.exec(first, "CREATE TABLE s (n)");
      expect(await app.call("_sqlite3_close", order[0] ?? 0)).toBe(Code.Ok);
      await app.exec(order[1] ?? 0, "INSERT INTO s VALUES (1)");
      expect(await app.call("_sqlite3_close", order[1] ?? 0)).toBe(Code.Ok);
      expect(await count(app, await app.open(PATH))).toBe(1);
      expect(await stored(files)).toBe(1);
    }
  });
  it("wait for a lock as long as they are told to", async () => {
    const { app, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n); BEGIN IMMEDIATE; INSERT INTO s VALUES (1)");
    await app.call("_sqlite3_busy_timeout", second, 30);
    const began = performance.now();
    expect(await app.exec(second, "INSERT INTO s VALUES (2)")).toBe(Code.Busy);
    expect(performance.now() - began).toBeGreaterThanOrEqual(29);
    await app.call("_sqlite3_busy_timeout", second, 5000);
    const insert = await app.prepare(second, "INSERT INTO s VALUES (3)"),
      writing = app.call("_sqlite3_step", insert),
      running = app.exec(second, "INSERT INTO s VALUES (4)");
    await app.exec(first, "INSERT INTO s VALUES (5); COMMIT");
    expect(await Promise.all([writing, running])).toEqual([Code.Done, Code.Ok]);
    expect(await count(app, first)).toBe(4);
    expect(performance.now() - began).toBeLessThan(4000);
  });
  it("take their timeout from SQL as well", async () => {
    const { app, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n); BEGIN IMMEDIATE");
    await app.call("_sqlite3_busy_handler", second, 0x9000, 7);
    await app.exec(second, "PRAGMA busy_timeout = 20000");
    const writing = app.exec(second, "INSERT INTO s VALUES (1)");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await app.exec(first, "COMMIT");
    expect(await writing).toBe(Code.Ok);
    await app.call("_sqlite3_busy_timeout", second, 40);
    expect(await number(app, second, "PRAGMA busy_timeout")).toBe(40);
  });
  it("ask the app's busy handler", async () => {
    const { app, first, second } = await opened(),
      asked: (readonly number[])[] = [];
    await app.exec(first, "CREATE TABLE s (n); BEGIN IMMEDIATE");
    app.functions.set(0x9000, (args) => {
      asked.push(args);
      return Number(args[1] !== 2);
    });
    await app.call("_sqlite3_busy_handler", second, 0x9000, 7);
    expect(await app.exec(second, "INSERT INTO s VALUES (1)")).toBe(Code.Busy);
    expect(asked).toEqual([0, 1, 2].map((attempt) => [7, attempt]));
  });
  it("do not wait for each other", async () => {
    const { app, first, second } = await opened();
    await app.exec(first, "CREATE TABLE s (n)");
    for (const db of [first, second]) {
      await app.call("_sqlite3_busy_timeout", db, 60_000);
      await app.exec(db, "BEGIN");
      await count(app, db);
    }
    expect(await app.exec(first, "INSERT INTO s VALUES (1)")).toBe(Code.Ok);
    // The first one's commit waits for this transaction to end.
    expect(await app.exec(second, "INSERT INTO s VALUES (2)")).toBe(Code.Busy);
    const committing = app.exec(first, "COMMIT");
    await app.exec(second, "ROLLBACK");
    expect(await committing).toBe(Code.Ok);
    expect(await count(app, second)).toBe(1);
  });
  it("share a write-ahead log, which never keeps a reader waiting", async () => {
    const { app, files, first, second } = await opened();
    expect((await app.scalar(first, "PRAGMA journal_mode=WAL")).text).toBe("wal");
    await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1)");
    expect(await stored(files)).toBe(1);
    await app.exec(second, "BEGIN");
    expect(await count(app, second)).toBe(1);
    expect(await app.exec(first, "BEGIN EXCLUSIVE; INSERT INTO s VALUES (2); COMMIT")).toBe(0);
    expect([await count(app, first), await count(app, second)]).toEqual([2, 1]);
    expect(await stored(files)).toBe(2);
    await app.exec(second, "COMMIT");
    expect(await count(app, second)).toBe(2);
    const sizes = app.allocate(8);
    expect(await app.call("_sqlite3_wal_checkpoint_v2", first, 0, 3, sizes, sizes + 4)).toBe(0);
    expect([app.word(sizes), app.word(sizes + 4)]).toEqual([0, 0]);
    for (const db of [first, second]) await app.call("_sqlite3_close", db);
    const writes = app.disk.writes,
      again = await app.open(PATH);
    expect((await app.scalar(again, "PRAGMA journal_mode")).text).toBe("wal");
    await app.exec(again, "INSERT INTO s VALUES (3)");
    expect(app.disk.writes).toBe(writes + 1);
    expect(await stored(files)).toBe(3);
  });
  it("save what one keeps to itself", async () => {
    for (const mode of ["DELETE", "WAL"]) {
      const { app, files, first } = await opened(undefined, 1);
      await app.exec(first, `PRAGMA journal_mode=${mode}; PRAGMA locking_mode=EXCLUSIVE`);
      await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1)");
      await app.exec(first, "INSERT INTO s VALUES (2)");
      expect(await stored(files)).toBe(2);
      expect(await app.exec(await app.open(PATH), "SELECT * FROM s")).toBe(Code.Busy);
    }
  });
});

describe("the file of a database", () => {
  it("is the same however its path is spelled, while databases in memory are private", async () => {
    const { app, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n)");
    const spelled = await app.open("/Documents/../Documents/./game.db"),
      uri = await openAs(app, "file:/Documents/game.db?mode=ro", OpenFlag.ReadWrite | 0x40);
    expect([await count(app, spelled), await count(app, uri.db)]).toEqual([0, 0]);
    expect(await app.exec(uri.db, "INSERT INTO s VALUES (1)")).toBe(Code.ReadOnly);
    for (const name of [":memory:", ""]) {
      const [one, other] = [await app.open(name), await app.open(name)];
      await app.exec(one, "CREATE TABLE private (n)");
      expect(await app.exec(other, "SELECT * FROM private")).toBe(Code.Error);
    }
  });
  it("can be attached to another connection", async () => {
    const { app, files, first } = await opened(undefined, 1),
      other = await app.open("/Documents/other.db");
    await app.exec(first, "CREATE TABLE s (n)");
    expect(await app.exec(other, `ATTACH '${PATH}' AS game; INSERT INTO game.s VALUES (1)`)).toBe(
      0,
    );
    expect(await count(app, first)).toBe(1);
    await app.exec(
      other,
      "BEGIN; CREATE TABLE s (n); INSERT INTO main.s VALUES (5); INSERT INTO game.s VALUES (2); COMMIT",
    );
    expect([await stored(files), await stored(files, undefined, "/Documents/other.db")]).toEqual([
      2, 1,
    ]);
    const attach = await app.prepare(first, "ATTACH '/Documents/new.db' AS new");
    expect(await app.call("_sqlite3_step", attach)).toBe(Code.Done);
    expect(files.has("/Documents/new.db")).toBe(true);
    const name = await app.call("_sqlite3_db_filename", other, app.text("game"));
    expect(app.string(Number(name))).toBe(PATH);
  });
  it("is created and written only as the flags allow", async () => {
    const app = guest(new Map<string, Uint8Array>());
    for (const flags of [OpenFlag.ReadOnly, OpenFlag.ReadWrite])
      expect((await openAs(app, PATH, flags)).code).toBe(Code.CannotOpen);
    const { db } = await openAs(app, PATH, OpenFlag.ReadWrite | OpenFlag.Create);
    await app.exec(db, "CREATE TABLE s (n)");
    const reader = await openAs(app, PATH, OpenFlag.ReadOnly);
    expect(await app.exec(reader.db, "INSERT INTO s VALUES (1)")).toBe(Code.ReadOnly);
    await app.exec(db, "INSERT INTO s VALUES (1)");
    expect(await count(app, reader.db)).toBe(1);
  });
  it("stays with its connections when it is deleted or replaced, and moves with them", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1), (2)");
    app.remove(PATH);
    const fresh = await app.open(PATH);
    expect(await app.exec(fresh, "CREATE TABLE s (n)")).toBe(Code.Ok);
    expect(await app.exec(first, "INSERT INTO s VALUES (3)")).toBe(Code.Ok);
    expect([await count(app, first), await count(app, fresh)]).toEqual([3, 0]);
    expect(await stored(files)).toBe(0);
    app.rename(PATH, "/Documents/moved.db");
    await app.exec(fresh, "INSERT INTO s VALUES (4)");
    expect(files.has(PATH)).toBe(false);
    expect(await stored(files, undefined, "/Documents/moved.db")).toBe(1);
    expect(await count(app, await app.open("/Documents/moved.db"))).toBe(1);
  });
  it("is read again after the app itself wrote it", async () => {
    const { app, files, first } = await opened(undefined, 1);
    await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1)");
    const old = files.get(PATH) ?? new Uint8Array();
    await app.exec(first, "INSERT INTO s VALUES (2)");
    files.set(PATH, old.slice());
    const second = await app.open(PATH);
    expect([await count(app, second), await count(app, first)]).toEqual([1, 1]);
    for (const db of [first, second]) await app.call("_sqlite3_close", db);
    files.set(PATH, new Uint8Array());
    expect(await app.exec(await app.open(PATH), "SELECT * FROM s")).toBe(Code.Error);
  });
  it("takes in its log, but not one that an earlier version left beside newer contents", async () => {
    const folder = mkdtempSync(join(tmpdir(), "retrove-")),
      path = join(folder, "shipped.db"),
      device = new DatabaseSync(path),
      read = (name: string) => new Uint8Array(readFileSync(name));
    device.exec("PRAGMA journal_mode=WAL; CREATE TABLE s (n); PRAGMA wal_checkpoint(TRUNCATE)");
    device.exec("INSERT INTO s VALUES (1), (2)");
    const [shipped, log] = [read(path), read(`${path}-wal`)];
    device.close();
    const before = (contents: Uint8Array) =>
      new Map([
        [PATH, contents],
        [`${PATH}-wal`, log],
      ]);
    expect(await stored(before(shipped))).toBe(2);
    // The version before did not read the log, and its saves ask for a rollback journal.
    writeFileSync(path, shipped);
    const played = new DatabaseSync(path);
    played.exec("PRAGMA journal_mode=DELETE; INSERT INTO s VALUES (3), (4), (5)");
    played.close();
    const files = before(read(path));
    rmSync(folder, { recursive: true });
    expect(await stored(files)).toBe(3);
    const { app, first } = await opened(files, 1);
    await app.exec(first, "INSERT INTO s VALUES (6)");
    expect([...files.keys()]).toEqual([PATH]);
    expect(await stored(files)).toBe(4);
  });
});
