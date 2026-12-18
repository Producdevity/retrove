import { describe, expect, it } from "vite-plus/test";
import { guest } from "./test-host";

const Code = { Ok: 0, Row: 100, Done: 101, Interrupt: 9, Auth: 23 } as const;
const Enc = { Utf8: 1 } as const;
const ValueArg = 0;
const CREATE_TABLE = 2;

type Guest = ReturnType<typeof guest>;
const word = (g: Guest, array: number, index: number) => g.word(array + index * 4);

/** Registers a guest function table entry and returns its address. */
function register(g: Guest, address: number, implementation: (args: readonly number[]) => number) {
  g.functions.set(address, implementation);
  return address;
}

describe("sqlite3_create_function", () => {
  it("runs a scalar guest function through value and result calls", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const double = register(g, 0x9000, ([context = 0, , argv = 0]) => {
      g.sync(
        "_sqlite3_result_int",
        context,
        g.sync("_sqlite3_value_int", word(g, argv, ValueArg)) * 2,
      );
      return 0;
    });
    expect(
      await g.call(
        "_sqlite3_create_function",
        db,
        g.text("double_it"),
        1,
        Enc.Utf8,
        0,
        double,
        0,
        0,
      ),
    ).toBe(Code.Ok);
    expect((await g.scalar(db, "SELECT double_it(21)")).integer).toBe(42);
  });

  it("returns text results and passes the user data through", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const tag = g.text("tag");
    const echo = register(g, 0x9000, ([context = 0, , argv = 0]) => {
      const text = g.string(g.sync("_sqlite3_value_text", word(g, argv, ValueArg)));
      const user = g.string(g.sync("_sqlite3_user_data", context));
      const result = g.text(`${user}:${text}`);
      g.sync("_sqlite3_result_text", context, result, -1, 0xffffffff);
      return 0;
    });
    await g.call(
      "_sqlite3_create_function_v2",
      db,
      g.text("tagged"),
      1,
      Enc.Utf8,
      tag,
      echo,
      0,
      0,
      0,
    );
    expect((await g.scalar(db, "SELECT tagged('x')")).text).toBe("tag:x");
  });

  it("accumulates an aggregate in guest memory and frees it afterwards", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE n(v INTEGER); INSERT INTO n VALUES (1),(2),(3)");
    const step = register(g, 0x9000, ([context = 0, , argv = 0]) => {
      const total = g.sync("_sqlite3_aggregate_context", context, 4);
      const value = g.sync("_sqlite3_value_int", word(g, argv, ValueArg));
      g.view.setInt32(total, g.view.getInt32(total, true) + value * value, true);
      return 0;
    });
    const final = register(g, 0x9010, ([context = 0]) => {
      const total = g.sync("_sqlite3_aggregate_context", context, 0);
      g.sync("_sqlite3_result_int", context, total ? g.view.getInt32(total, true) : -1);
      return 0;
    });
    await g.call("_sqlite3_create_function", db, g.text("sum_sq"), 1, Enc.Utf8, 0, 0, step, final);
    expect((await g.scalar(db, "SELECT sum_sq(v) FROM n")).integer).toBe(14);
    expect(g.freed.length).toBeGreaterThan(0);
  });

  it("calls the destructor when a function is replaced", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const destroyed: number[] = [];
    const destroy = register(g, 0x9020, ([pointer = 0]) => {
      destroyed.push(pointer);
      return 0;
    });
    const noop = register(g, 0x9000, () => 0);
    await g.call(
      "_sqlite3_create_function_v2",
      db,
      g.text("f"),
      0,
      Enc.Utf8,
      77,
      noop,
      0,
      0,
      destroy,
    );
    await g.call("_sqlite3_create_function_v2", db, g.text("f"), 0, Enc.Utf8, 0, noop, 0, 0, 0);
    expect(destroyed).toEqual([77]);
  });

  it("reports the error a guest function sets", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const fail = register(g, 0x9000, ([context = 0]) => {
      g.sync("_sqlite3_result_error", context, g.text("boom"), -1);
      return 0;
    });
    await g.call("_sqlite3_create_function", db, g.text("fails"), 0, Enc.Utf8, 0, fail, 0, 0);
    const statement = await g.prepare(db, "SELECT fails()");
    expect(await g.call("_sqlite3_step", statement)).toBe(1);
    expect(g.string(Number(await g.call("_sqlite3_errmsg", db)))).toBe("boom");
  });
});

describe("auxiliary data", () => {
  it("caches per-argument data across calls and runs the guest destructor", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE n(v); INSERT INTO n VALUES (1),(1),(1)");
    const destroyed: number[] = [];
    const destroy = register(g, 0x9020, ([data = 0]) => {
      destroyed.push(data);
      return 0;
    });
    const cached = register(g, 0x9000, ([context = 0]) => {
      const previous = g.sync("_sqlite3_get_auxdata", context, 0);
      if (!previous) g.sync("_sqlite3_set_auxdata", context, 0, 0x777, destroy);
      g.sync("_sqlite3_result_int", context, previous ? 1 : 0);
      return 0;
    });
    await g.call("_sqlite3_create_function", db, g.text("cached"), 1, Enc.Utf8, 0, cached, 0, 0);
    expect((await g.scalar(db, "SELECT sum(cached('k')) FROM n")).integer).toBe(2);
    expect((await g.scalar(db, "SELECT group_concat(cached('k'), '') FROM n")).text).toBe("011");
    expect(destroyed).toContain(0x777);
  });
});

describe("collations and hooks", () => {
  it("orders rows with a guest collation", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE w(v TEXT); INSERT INTO w VALUES ('a'),('c'),('b')");
    const reverse = register(g, 0x9000, ([, , first = 0, , second = 0]) => {
      const [a, b] = [g.string(first), g.string(second)];
      return a < b ? 1 : a > b ? -1 : 0;
    });
    expect(await g.call("_sqlite3_create_collation", db, g.text("REV"), Enc.Utf8, 0, reverse)).toBe(
      Code.Ok,
    );
    const result = await g.scalar(
      db,
      "SELECT group_concat(v, '') FROM (SELECT v FROM w ORDER BY v COLLATE REV)",
    );
    expect(result.text).toBe("cba");
  });

  it("reports updates, commits and rollbacks to guest hooks", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const seen: string[] = [];
    const update = register(
      g,
      0x9000,
      ([argument = 0, operation = 0, database = 0, table = 0, low = 0]) => {
        seen.push(`${argument}:${operation}:${g.string(database)}:${g.string(table)}:${low}`);
        return 0;
      },
    );
    const note = (label: string) => (args: readonly number[]) => {
      seen.push(`${label}:${args[0]}`);
      return 0;
    };
    const commit = register(g, 0x9010, note("commit"));
    const rollback = register(g, 0x9020, note("rollback"));
    await g.call("_sqlite3_update_hook", db, update, 5);
    await g.call("_sqlite3_commit_hook", db, commit, 6);
    await g.call("_sqlite3_rollback_hook", db, rollback, 7);
    await g.exec(db, "CREATE TABLE t(a); INSERT INTO t VALUES (1)");
    await g.exec(db, "BEGIN; INSERT INTO t VALUES (2); ROLLBACK");
    expect(seen).toEqual(["commit:6", "5:18:main:t:1", "commit:6", "5:18:main:t:2", "rollback:7"]);
  });

  it("lets a guest authorizer and progress handler stop work", async () => {
    const g = guest(new Map());
    const db = await g.open();
    await g.exec(db, "CREATE TABLE t(a)");
    const authorizer = register(g, 0x9000, ([, action = 0]) => (action === CREATE_TABLE ? 1 : 0));
    await g.call("_sqlite3_set_authorizer", db, authorizer, 0);
    expect(await g.exec(db, "CREATE TABLE denied(a)")).toBe(Code.Auth);
    await g.call("_sqlite3_set_authorizer", db, 0, 0);
    const progress = register(g, 0x9010, () => 1);
    await g.call("_sqlite3_progress_handler", db, 1, progress, 0);
    const statement = await g.prepare(
      db,
      "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<100000) SELECT count(*) FROM c",
    );
    expect(await g.call("_sqlite3_step", statement)).toBe(Code.Interrupt);
  });

  it("reports statement text to a trace callback", async () => {
    const g = guest(new Map());
    const db = await g.open();
    const traced: string[] = [];
    const trace = register(g, 0x9000, ([, sql = 0]) => {
      traced.push(g.string(sql));
      return 0;
    });
    await g.call("_sqlite3_trace", db, trace, 0);
    await g.exec(db, "SELECT 1");
    expect(traced).toEqual(["SELECT 1"]);
  });
});
