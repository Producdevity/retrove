import { describe, expect, it } from "vite-plus/test";
import { Code, count, number, opened, stored } from "./sharing-fixture";
import type { Guest } from "./sharing-fixture";
import { engine } from "./test-host";

const CALLBACK = 0x9000;
const UTF8 = 1;
const LONG = 5000;
const STACK = "emscripten_stack_get_current";
/** What a longjmp, a C++ exception or the end of a thread is on its way through host functions. */
class Leaving extends Error {}

type Install = (app: Guest, db: number) => Promise<unknown>;
const hook =
  (name: string): Install =>
  (app, db) =>
    app.call(name, db, CALLBACK, 0);
const custom =
  (...callbacks: [number, number, number]): Install =>
  (app, db) =>
    app.call("_sqlite3_create_function", db, app.text("f"), 1, UTF8, 0, ...callbacks);
/** Guest callbacks that SQLite calls in the middle of its work, and what makes it call them. */
const CALLBACKS: readonly (readonly [string, Install, string])[] = [
  ["a function", custom(CALLBACK, 0, 0), "INSERT INTO s SELECT f(n) FROM s"],
  ["the step of an aggregate", custom(0, CALLBACK, 0x9010), "INSERT INTO s SELECT f(n) FROM s"],
  ["the end of an aggregate", custom(0, 0x9010, CALLBACK), "INSERT INTO s SELECT f(n) FROM s"],
  [
    "a collation",
    (app, db) => app.call("_sqlite3_create_collation", db, app.text("c"), UTF8, 0, CALLBACK),
    "INSERT INTO s SELECT n FROM s ORDER BY CAST(n AS TEXT) COLLATE c",
  ],
  ["a commit hook", hook("_sqlite3_commit_hook"), "INSERT INTO s VALUES (9)"],
  ["an update hook", hook("_sqlite3_update_hook"), "INSERT INTO s VALUES (9)"],
  ["an authorizer", hook("_sqlite3_set_authorizer"), "INSERT INTO s VALUES (9)"],
  ["a trace", hook("_sqlite3_trace"), "INSERT INTO s VALUES (9)"],
  [
    "a progress handler",
    (app, db) => app.call("_sqlite3_progress_handler", db, 1, CALLBACK, 0),
    "INSERT INTO s VALUES (9)",
  ],
];
async function prepared() {
  const each = await opened(),
    { app, first } = each;
  await app.exec(first, "CREATE TABLE s (n); INSERT INTO s VALUES (1), (2), (3)");
  const error = new Leaving();
  let calls = 0;
  app.functions.set(CALLBACK, () => {
    calls++;
    throw error;
  });
  return { ...each, error, calls: () => calls };
}

describe.each(CALLBACKS)("a guest that leaves SQLite from %s", (_, install, sql) => {
  it("leaves it whole, and the change undone", async () => {
    const { app, files, first, second, error, calls } = await prepared(),
      stack = (await engine).number(STACK);
    await install(app, first);
    await expect(app.exec(first, sql)).rejects.toBe(error);
    expect(calls()).toBe(1);
    expect((await engine).number(STACK)).toBe(stack);
    expect(await count(app, second)).toBe(3);
    expect(await app.exec(second, "INSERT INTO s VALUES (4)")).toBe(Code.Ok);
    app.functions.set(CALLBACK, () => 0);
    expect(await count(app, first)).toBe(4);
    expect(await app.call("_sqlite3_close", first)).toBe(Code.Ok);
    expect(await stored(files)).toBe(4);
  });
  it("can finalize the statement it left", async () => {
    const { app, first, second, error } = await prepared();
    await install(app, first);
    const slot = app.allocate(4);
    const work = async () => {
      await app.call("_sqlite3_prepare_v2", first, app.text(sql), -1, slot, 0);
      await app.call("_sqlite3_step", app.word(slot));
    };
    await expect(work()).rejects.toBe(error);
    expect(await app.exec(second, "INSERT INTO s VALUES (4)")).toBe(Code.Ok);
    expect(await app.call("_sqlite3_finalize", app.word(slot))).not.toBe(Code.Misuse);
    expect(await app.call("_sqlite3_close", first)).toBe(Code.Ok);
  });
});
describe("a guest that leaves", () => {
  it("a script from the callback for its rows ends the statement", async () => {
    const { app, first, second, error } = await prepared(),
      sql = app.text("SELECT n FROM s");
    await expect(app.call("_sqlite3_exec", first, sql, CALLBACK, 0, 0)).rejects.toBe(error);
    expect(await app.exec(second, "BEGIN EXCLUSIVE; COMMIT")).toBe(Code.Ok);
    expect(await app.call("_sqlite3_close", first)).toBe(Code.Ok);
  });
  it.each([
    ["_sqlite3_exec", [0, 0, 0]],
    ["_sqlite3_get_table", [0x8000, 0, 0, 0]],
  ])("%s from a busy handler ends its statement", async (name, rest) => {
    const { app, first, second, error } = await prepared();
    await app.exec(first, "BEGIN IMMEDIATE");
    await app.call("_sqlite3_busy_handler", second, CALLBACK, 0);
    const sql = app.text("SELECT 1; INSERT INTO s VALUES (9)");
    await expect(app.call(name, second, sql, ...rest)).rejects.toBe(error);
    await app.exec(first, "COMMIT");
    expect(await app.call("_sqlite3_close", second)).toBe(Code.Ok);
    expect(await count(app, first)).toBe(3);
  });
  it("a function inside a function leaves both", async () => {
    const { app, first, second, error, calls } = await prepared(),
      inner = await app.prepare(second, "SELECT count(*) FROM s");
    await custom(CALLBACK, 0, 0)(app, first);
    await custom(0x9020, 0, 0)(app, second);
    const nested = await app.prepare(second, "SELECT f(1)");
    app.functions.set(CALLBACK, () => app.sync("_sqlite3_step", nested));
    app.functions.set(0x9020, () => {
      throw error;
    });
    await expect(app.exec(first, "SELECT f(1)")).rejects.toBe(error);
    expect(calls()).toBe(0);
    expect(await app.call("_sqlite3_step", inner)).toBe(Code.Row);
  });
  it("a function that catches what a call in it threw goes on", async () => {
    const { app, first, second, error } = await prepared();
    await custom(0x9020, 0, 0)(app, first);
    await custom(CALLBACK, 0, 0)(app, second);
    const nested = await app.prepare(second, "SELECT f(1)");
    app.functions.set(0x9020, ([context = 0]) => {
      expect(() => app.sync("_sqlite3_step", nested)).toThrow(error);
      return app.sync("_sqlite3_result_int", context, 7);
    });
    expect(await number(app, first, "SELECT f(1)")).toBe(7);
  });
  it("what was committed before the callback is stored", async () => {
    const { app, files, first, error } = await prepared();
    await app.call("_sqlite3_profile", first, CALLBACK, 0);
    const insert = app.exec(first, "INSERT INTO s VALUES (4)");
    await expect(insert).rejects.toBe(error);
    expect(await count(app, first).catch(() => 4)).toBe(4);
    await app.databases.saves.settled();
    expect(await stored(files)).toBe(4);
  });
  it("a wait for a lock lets the statement go", async () => {
    const { app, first, second, error } = await prepared();
    await app.call("_sqlite3_busy_timeout", second, LONG);
    const insert = await app.prepare(second, "INSERT INTO s VALUES (9)");
    await app.exec(first, "BEGIN IMMEDIATE");
    const { host } = app.databases,
      wait = host.wait;
    Object.assign(host, { wait: () => Promise.reject(error) });
    await expect(app.call("_sqlite3_step", insert)).rejects.toBe(error);
    Object.assign(host, { wait });
    await app.exec(first, "COMMIT");
    expect(await app.call("_sqlite3_finalize", insert)).toBe(Code.Busy);
    expect(await app.call("_sqlite3_close", second)).toBe(Code.Ok);
  });
});
