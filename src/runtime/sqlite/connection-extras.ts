import type { GuestArguments } from "../ios/objc/host";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import type { GuestCopies } from "./guest-copies";
import { int64 } from "./numbers";
import type { SqliteImports } from "./statements";
import { encodeUtf16 } from "./utf16";

const Arg = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4 } as const;
const NOT_FOUND = 12;
const WAL_NOT_ACTIVE = -1;
const DbConfig = { MainDatabaseName: 1000, Lookaside: 1001 } as const;
const MAIN = "main";
const INT64_BYTES = 8;
const INT64_PAIR_BYTES = 16;
const ENCODER = new TextEncoder();
const UNIT_BYTES = 2;
const NOT_ATTACHED = -1;

type Use = (objects: SqliteObjects, connection: Connection, a: GuestArguments) => number | bigint;

const connected =
  (ready: () => SqliteObjects, use: Use, missing: number | bigint = SqliteCode.Misuse) =>
  (a: GuestArguments) => {
    const objects = ready();
    const connection = objects.connection(a(Arg.First));
    return connection ? use(objects, connection, a) : missing;
  };

function connectionInfo(ready: () => SqliteObjects, copies: GuestCopies): SqliteImports {
  const plain = (name: string, ...extra: number[]) =>
    connected(ready, (objects, connection, a) =>
      objects.engine.number(name, connection.db, ...extra.map((index) => a(index) | 0)),
    );
  const withName = (objects: SqliteObjects, pointer: number, use: (copy: number) => number) => {
    const copy = pointer ? objects.engine.copyString(objects.host.cString(pointer)) : 0;
    try {
      return use(copy);
    } finally {
      objects.engine.free(copy);
    }
  };
  return {
    _sqlite3_db_filename: connected(
      ready,
      (objects, connection, a) => {
        const name = a(Arg.Second)
          ? new TextDecoder().decode(objects.host.cString(a(Arg.Second)))
          : MAIN;
        return name === MAIN ? copies.keep(ENCODER.encode(connection.path ?? "")) : 0;
      },
      0,
    ),
    _sqlite3_db_readonly: connected(
      ready,
      (objects, connection, a) =>
        withName(objects, a(Arg.Second), (copy) =>
          objects.engine.number("sqlite3_db_readonly", connection.db, copy),
        ),
      NOT_ATTACHED,
    ),
    _sqlite3_busy_timeout: plain("sqlite3_busy_timeout", Arg.Second),
    _sqlite3_limit: plain("sqlite3_limit", Arg.Second, Arg.Third),
    _sqlite3_extended_result_codes: plain("sqlite3_extended_result_codes", Arg.Second),
    _sqlite3_interrupt: connected(
      ready,
      (objects, connection) => {
        objects.engine.run("sqlite3_interrupt", connection.db);
        return 0;
      },
      0,
    ),
    _sqlite3_set_last_insert_rowid: connected(
      ready,
      (objects, connection, a) => {
        const rowid = int64(a(Arg.Second), a(Arg.Third));
        objects.engine.run("sqlite3_set_last_insert_rowid", connection.db, rowid);
        return 0;
      },
      0,
    ),
    _sqlite3_errmsg16: connected(
      ready,
      (objects, connection) => {
        const pointer = objects.engine.number("sqlite3_errmsg", connection.db);
        const message = new TextDecoder().decode(objects.engine.cString(pointer));
        return copies.keep(encodeUtf16(message), UNIT_BYTES);
      },
      0,
    ),
    _sqlite3_db_mutex: connected(ready, () => 0, 0),
  };
}

function databaseStatus(ready: () => SqliteObjects): SqliteImports {
  return {
    _sqlite3_db_status: connected(ready, (objects, connection, a) => {
      const { engine, host } = objects;
      return engine.withPointer((current) =>
        engine.withPointer((highwater) => {
          const code = engine.number(
            "sqlite3_db_status",
            connection.db,
            a(Arg.Second) | 0,
            current,
            highwater,
            a(Arg.Fifth) | 0,
          );
          if (a(Arg.Third)) host.write(a(Arg.Third), engine.word(current));
          if (a(Arg.Fourth)) host.write(a(Arg.Fourth), engine.word(highwater));
          return code;
        }),
      );
    }),
    _sqlite3_db_status64: connected(ready, (objects, connection, a) => {
      const { engine, host } = objects;
      const slots = engine.allocate(INT64_PAIR_BYTES);
      try {
        const code = engine.number(
          "sqlite3_db_status64",
          connection.db,
          a(Arg.Second) | 0,
          slots,
          slots + INT64_BYTES,
          a(Arg.Fifth) | 0,
        );
        const bytes = engine.read(slots, INT64_PAIR_BYTES);
        if (a(Arg.Third)) host.writeBytes(a(Arg.Third), bytes.subarray(0, INT64_BYTES));
        if (a(Arg.Fourth)) host.writeBytes(a(Arg.Fourth), bytes.subarray(INT64_BYTES));
        return code;
      } finally {
        engine.free(slots);
      }
    }),
    _sqlite3_db_release_memory: connected(ready, () => SqliteCode.Ok),
  };
}

/** Settings whose effect cannot reach a browser-backed database are accepted or reported as SQLite does. */
function configuration(ready: () => SqliteObjects): SqliteImports {
  return {
    _sqlite3_db_config: connected(ready, (objects, connection, a) => {
      const operation = a(Arg.Second);
      if (operation === DbConfig.Lookaside) return SqliteCode.Ok;
      if (operation === DbConfig.MainDatabaseName) return SqliteCode.Error;
      return objects.engine.withPointer((slot) => {
        const code = objects.engine.number(
          "sqlite3__wasm_db_config_ip",
          connection.db,
          operation,
          a(Arg.Third) | 0,
          slot,
        );
        if (a(Arg.Fourth)) objects.host.write(a(Arg.Fourth), objects.engine.word(slot));
        return code;
      });
    }),
    _sqlite3_file_control: connected(ready, () => NOT_FOUND),
    _sqlite3_wal_autocheckpoint: connected(ready, () => SqliteCode.Ok),
    _sqlite3_wal_checkpoint: connected(ready, () => SqliteCode.Ok),
    _sqlite3_wal_checkpoint_v2: connected(ready, (objects, _connection, a) => {
      for (const output of [a(Arg.Fourth), a(Arg.Fifth)])
        if (output) objects.host.write(output, WAL_NOT_ACTIVE >>> 0);
      return SqliteCode.Ok;
    }),
  };
}

/** Connection queries, limits and per-database settings. */
export function connectionExtras(ready: () => SqliteObjects, copies: GuestCopies): SqliteImports {
  return { ...connectionInfo(ready, copies), ...databaseStatus(ready), ...configuration(ready) };
}
