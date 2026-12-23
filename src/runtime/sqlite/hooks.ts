import type { GuestArguments } from "../ios/objc/host";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import type { Implementation } from "./trampoline";
import { Arg, type CallbackServices } from "./functions";
import { withGuestStrings } from "./guest-scope";
import { words } from "./numbers";
import type { SqliteImports } from "./statements";

const TraceEvent = { Statement: 1, Profile: 2 } as const;
const NANOSECONDS_BYTES = 8;

interface Handler {
  readonly callback: number;
  readonly argument: number;
}
interface Tracing {
  trace?: Handler;
  profile?: Handler;
}
type Run = (objects: SqliteObjects, ...args: number[]) => number | undefined;
/** The answer of an authorizer, a progress handler or a commit hook that stops the statement. */
const STOP = 1;
type Use = (objects: SqliteObjects, connection: Connection, a: GuestArguments) => number;

const connected =
  (services: CallbackServices, use: Use, missing: number) =>
  (a: GuestArguments): number => {
    const objects = services.ready();
    const connection = objects.connection(a(Arg.First));
    return connection ? use(objects, connection, a) : missing;
  };

/** What SQLite hears from a hook the guest left: to stop, or at least not to commit. */
const leaving =
  (objects: SqliteObjects, connection: Connection): Implementation =>
  () => {
    objects.refuseCommit(connection);
    return STOP;
  };

/** Installs `callback` as a trampoline for the engine's handler of `kind`; returns its slot, or 0 to clear. */
function install(
  services: CallbackServices,
  connection: Connection,
  kind: string,
  callback: number,
  signature: string,
  run: Run,
): number {
  const objects = services.ready(),
    table = services.trampolines();
  const slot = callback
    ? table.install(
        signature,
        (...args) => run(objects, ...args.map(Number)),
        leaving(objects, connection),
      )
    : 0;
  table.replace(`${kind}:${connection.db}`, slot ? [slot] : []);
  return slot;
}

const callGuest = (objects: SqliteObjects, callback: number, args: number[]) =>
  objects.host.callGuestSync(callback, args);

/** Hooks that take (db, callback, argument) and return the previous argument. */
function transactionHooks(services: CallbackServices): SqliteImports {
  const hook = (name: string, signature: string, returns: boolean) =>
    connected(
      services,
      (objects, connection, a) => {
        const callback = a(Arg.Second);
        const slot = install(services, connection, name, callback, signature, (o, argument = 0) => {
          const value = callGuest(o, callback, [argument]);
          return returns ? value : undefined;
        });
        if (name === "commit_hook") connection.commitHook = [slot, a(Arg.Third)];
        return objects.engine.number(`sqlite3_${name}`, connection.db, slot, a(Arg.Third));
      },
      0,
    );
  return {
    _sqlite3_commit_hook: hook("commit_hook", "i>i", true),
    _sqlite3_rollback_hook: hook("rollback_hook", "i>", false),
  };
}

function runtimeHandlers(services: CallbackServices): SqliteImports {
  return {
    _sqlite3_progress_handler: connected(
      services,
      (objects, connection, a) => {
        const callback = a(Arg.Third);
        const slot = install(services, connection, "progress", callback, "i>i", (o, argument = 0) =>
          callGuest(o, callback, [argument]),
        );
        objects.engine.run(
          "sqlite3_progress_handler",
          connection.db,
          a(Arg.Second) | 0,
          slot,
          a(Arg.Fourth),
        );
        return 0;
      },
      0,
    ),
    _sqlite3_busy_handler: connected(
      services,
      (objects, connection, a) =>
        objects.setBusyRule(connection, {
          handler: a(Arg.Second),
          argument: a(Arg.Third),
          timeout: 0,
        }),
      SqliteCode.Misuse,
    ),
    _sqlite3_set_authorizer: connected(
      services,
      (objects, connection, a) => {
        const callback = a(Arg.Second);
        const slot = install(
          services,
          connection,
          "authorizer",
          callback,
          "iiiiii>i",
          (o, argument = 0, action = 0, ...names) =>
            withGuestStrings(o, names, (copies) =>
              callGuest(o, callback, [argument, action, ...copies]),
            ),
        );
        return objects.engine.number("sqlite3_set_authorizer", connection.db, slot, a(Arg.Third));
      },
      SqliteCode.Misuse,
    ),
  };
}

function updateHook(services: CallbackServices): SqliteImports {
  return {
    _sqlite3_update_hook: connected(
      services,
      (objects, connection, a) => {
        const callback = a(Arg.Second);
        const table = services.trampolines();
        const slot = callback
          ? table.install(
              "iiiil>",
              (argument, operation, database, name, rowid) =>
                withGuestStrings(objects, [Number(database), Number(name)], (names) => {
                  const [low, high] = words(BigInt(rowid));
                  callGuest(objects, callback, [
                    Number(argument),
                    Number(operation),
                    ...names,
                    low,
                    high,
                  ]);
                  return undefined;
                }),
              leaving(objects, connection),
            )
          : 0;
        table.replace(`update_hook:${connection.db}`, slot ? [slot] : []);
        return objects.engine.number("sqlite3_update_hook", connection.db, slot, a(Arg.Third));
      },
      0,
    ),
  };
}

/** sqlite3_trace and sqlite3_profile share the engine's single sqlite3_trace_v2 callback. */
function tracing(services: CallbackServices): SqliteImports {
  const handlers = new Map<number, Tracing>();
  const dispatch =
    (state: Tracing) =>
    (objects: SqliteObjects, ...args: number[]) => {
      const [type = 0, , statement = 0, extra = 0] = args;
      const { engine } = objects;
      const { trace, profile } = state;
      if (type === TraceEvent.Statement && trace) {
        const expanded = engine.number("sqlite3_expanded_sql", statement);
        const text = expanded || engine.number("sqlite3_sql", statement);
        withGuestStrings(objects, [text], ([sql = 0]) =>
          callGuest(objects, trace.callback, [trace.argument, sql]),
        );
        if (expanded) engine.run("sqlite3_free", expanded);
      } else if (type === TraceEvent.Profile && profile) {
        const view = new DataView(engine.read(extra, NANOSECONDS_BYTES).buffer);
        const [low, high] = words(view.getBigUint64(0, true));
        withGuestStrings(objects, [engine.number("sqlite3_sql", statement)], ([sql = 0]) =>
          callGuest(objects, profile.callback, [profile.argument, sql, low, high]),
        );
      }
      return 0;
    };
  const apply = (objects: SqliteObjects, connection: Connection, state: Tracing) => {
    const mask =
      (state.trace ? TraceEvent.Statement : 0) | (state.profile ? TraceEvent.Profile : 0);
    const slot = install(services, connection, "trace", mask, "iiii>i", dispatch(state));
    objects.engine.number("sqlite3_trace_v2", connection.db, mask, slot, 0);
  };
  const tracer = (kind: keyof Tracing) =>
    connected(
      services,
      (objects, connection, a) => {
        const state = handlers.get(connection.db) ?? {};
        const previous = state[kind]?.argument ?? 0;
        if (a(Arg.Second)) state[kind] = { callback: a(Arg.Second), argument: a(Arg.Third) };
        else delete state[kind];
        handlers.set(connection.db, state);
        apply(objects, connection, state);
        return previous;
      },
      0,
    );
  const walArguments = new Map<number, number>();
  return {
    _sqlite3_trace: tracer("trace"),
    _sqlite3_profile: tracer("profile"),
    _sqlite3_wal_hook: connected(
      services,
      (_objects, connection, a) => {
        const previous = walArguments.get(connection.db) ?? 0;
        walArguments.set(connection.db, a(Arg.Third));
        return previous;
      },
      0,
    ),
  };
}

/** Connection hooks, handlers and the authorizer; each runs its guest callback inside SQLite. */
export function hookImports(services: CallbackServices): SqliteImports {
  return {
    ...transactionHooks(services),
    ...runtimeHandlers(services),
    ...updateHook(services),
    ...tracing(services),
  };
}
