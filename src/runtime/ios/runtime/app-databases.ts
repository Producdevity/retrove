import { loadSqlite } from "../../sqlite/engine";
import { databaseStorage } from "../../sqlite/guest-files";
import { SharedDatabases } from "../../sqlite/shared/databases";
import type { WaitPoll } from "../threads/thread-types";
import type { ImportContext, SystemLayer } from "./guest-imports";

/** The database files of an app, which SQLite and Core Data share. */
export function appDatabases(
  { gates, options, runner }: ImportContext,
  { sys }: SystemLayer,
): SharedDatabases {
  const polls = new Map<number, WaitPoll>();
  let last = 0;
  // A thread only lets the others run while its own code waits.
  const wait = async (poll: WaitPoll): Promise<void> => {
    const token = ++last,
      gate = gates.hostGate({ library: "libsqlite3", name: "database lock" }, (a) => {
        const waited = polls.get(a(0));
        if (!waited) throw new Error("Unknown wait for a database lock");
        return { wait: waited };
      });
    polls.set(token, poll);
    await runner.nested(gate, [token]).finally(() => polls.delete(token));
  };
  return new SharedDatabases({
    ...databaseStorage(sys),
    engine: loadSqlite,
    wait,
    warn: (message, details) => options.diagnostic("warn", "sqlite", message, details),
  });
}
