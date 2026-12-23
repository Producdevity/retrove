import { describe, expect, it } from "vite-plus/test";
import { Code, count, number, opened } from "./sharing-fixture";
import type { Guest } from "./sharing-fixture";

const HOURS = 500_000_000;
const SHORT = 10;
const LONG = 5000;
const HANDLER = 0x9000;

/** Two connections, of which the first holds a lock and the second waits as long as it is told to. */
async function locked(timeout: number, lock = "IMMEDIATE") {
  const each = await opened(),
    { app, first, second } = each;
  await app.exec(first, "CREATE TABLE s (n)");
  await app.call("_sqlite3_busy_timeout", second, timeout);
  const insert = await app.prepare(second, "INSERT INTO s VALUES (?1)");
  await app.call("_sqlite3_bind_int", insert, 1, 3);
  const select = await app.prepare(second, "SELECT count(*) FROM s");
  await app.exec(first, `BEGIN ${lock}; INSERT INTO s VALUES (1)`);
  return { ...each, insert, select };
}
async function backupOf(app: Guest, source: number, destination: number) {
  const main = app.text("main");
  return Number(await app.call("_sqlite3_backup_init", destination, main, source, main));
}

describe("a connection that waits for a lock", () => {
  it("never keeps the page from running, however long it may wait", async () => {
    for (const set of ["_sqlite3_busy_timeout", "PRAGMA"]) {
      const { app, first, second, insert } = await locked(0);
      if (set === "PRAGMA") await app.exec(second, `PRAGMA busy_timeout = ${HOURS}`);
      else await app.call(set, second, HOURS);
      const began = performance.now(),
        writing = app.call("_sqlite3_step", insert),
        blocked = performance.now() - began;
      await app.exec(first, "COMMIT");
      expect(await writing).toBe(Code.Done);
      expect(blocked).toBeLessThan(100);
    }
  });
  it("reads back the timeout it was given, by whichever way", async () => {
    const { app, first } = await opened(undefined, 1),
      timeout = () => number(app, first, "PRAGMA main.Busy_Timeout");
    expect(await timeout()).toBe(0);
    await app.call("_sqlite3_busy_timeout", first, HOURS);
    expect(await timeout()).toBe(HOURS);
    expect(await number(app, first, "PRAGMA busy_timeout = 70")).toBe(70);
    expect(await timeout()).toBe(70);
    await app.call("_sqlite3_busy_handler", first, HANDLER, 0);
    expect(await timeout()).toBe(0);
    await app.exec(first, "SELECT 1; PRAGMA busy_timeout = 80; SELECT 2");
    expect(await timeout()).toBe(80);
    await app.exec(first, "PRAGMA busy_timeout = 0");
    expect(await timeout()).toBe(0);
  });
  it("keeps its handler when only the timeout is read", async () => {
    const { app, second, insert } = await locked(0);
    await app.call("_sqlite3_busy_handler", second, HANDLER, 7);
    await number(app, second, "PRAGMA busy_timeout");
    expect(await app.call("_sqlite3_step", insert)).toBe(Code.Busy);
    expect(app.callbacks).toEqual([[7, 0]]);
  });
  it("keeps the error of a step that waited in vain", async () => {
    const { app, second, insert } = await locked(SHORT);
    expect(await app.call("_sqlite3_step", insert)).toBe(Code.Busy);
    expect(await app.call("_sqlite3_errcode", second)).toBe(Code.Busy);
  });
  it("finishes a step whose statement is finalized meanwhile", async () => {
    const { app, first, insert } = await locked(LONG),
      writing = app.call("_sqlite3_step", insert);
    expect(await app.call("_sqlite3_finalize", insert)).toBe(Code.Ok);
    expect(await app.call("_sqlite3_finalize", insert)).toBe(Code.Ok);
    await app.exec(first, "COMMIT");
    expect(await writing).toBe(Code.Done);
    expect(await count(app, first)).toBe(2);
  });
  it("lets go of its lock when the statement is reset meanwhile", async () => {
    const { app, first, select } = await locked(LONG, "EXCLUSIVE"),
      reading = app.call("_sqlite3_step", select);
    expect(await app.call("_sqlite3_reset", select)).toBe(Code.Ok);
    await app.exec(first, "COMMIT");
    expect(await reading).toBe(Code.Row);
    expect(await app.exec(first, "BEGIN EXCLUSIVE")).toBe(Code.Ok);
  });
  it("writes what was bound before the step", async () => {
    const { app, first, insert } = await locked(LONG),
      writing = app.call("_sqlite3_step", insert);
    expect(await app.call("_sqlite3_bind_int", insert, 1, 4)).toBe(Code.Misuse);
    expect(await app.call("_sqlite3_clear_bindings", insert)).toBe(Code.Ok);
    await app.exec(first, "COMMIT");
    expect(await writing).toBe(Code.Done);
    expect(await number(app, first, "SELECT max(n) FROM s")).toBe(3);
  });
  it("stays open until the step is over", async () => {
    const { app, first, second, insert } = await locked(LONG),
      writing = app.call("_sqlite3_step", insert);
    expect(await app.call("_sqlite3_close", second)).toBe(Code.Busy);
    expect(await app.call("_sqlite3_close_v2", second)).toBe(Code.Ok);
    await app.exec(first, "COMMIT");
    expect(await writing).toBe(Code.Done);
    expect(await app.call("_sqlite3_finalize", insert)).toBe(Code.Ok);
    expect(await count(app, first)).toBe(2);
  });
  it("tells of a statement it could not compile although it is closed meanwhile", async () => {
    const { app, second } = await locked(SHORT, "EXCLUSIVE"),
      preparing = app.prepare(second, "SELECT * FROM missing");
    await app.call("_sqlite3_close_v2", second);
    expect(await preparing).toBe(0);
  });
});
describe("a backup that waits for a lock", () => {
  it("asks the connection that met it", async () => {
    const { app, second } = await locked(0, "EXCLUSIVE"),
      backup = await backupOf(app, second, await app.open());
    await app.call("_sqlite3_busy_handler", second, HANDLER, 7);
    app.functions.set(HANDLER, () => 0);
    expect(await app.call("_sqlite3_backup_step", backup, -1)).toBe(Code.Busy);
    expect(app.callbacks).toEqual([[7, 0]]);
  });
  it("copies once the lock is gone, though it is finished meanwhile", async () => {
    const { app, first, second } = await locked(LONG, "EXCLUSIVE"),
      copy = await app.open(),
      backup = await backupOf(app, second, copy),
      copying = app.call("_sqlite3_backup_step", backup, -1);
    expect(await app.call("_sqlite3_backup_finish", backup)).toBe(Code.Ok);
    await app.exec(first, "COMMIT");
    expect(await copying).toBe(Code.Done);
    expect(await count(app, copy)).toBe(1);
  });
});
