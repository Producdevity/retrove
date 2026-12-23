import { endingBy } from "../ios/threads/timed-wait";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import { pragma } from "./pragma";

/** The function an app gives sqlite3_busy_handler. */
export interface BusyHandler {
  readonly handler: number;
  readonly argument: number;
}
const PRIMARY_CODE = 0xff;
/** How long others get before a handler that did not sleep is asked again. */
const TURN_MS = 1;

/**
 * Runs a call into SQLite. When it stops at another connection's lock, waits as the connection
 * asked for, while other threads run, and tries again; SQLite itself could only wait in vain.
 */
export function settle(
  objects: SqliteObjects,
  connection: Connection,
  attempt: () => number,
): number | Promise<number> {
  forget(objects);
  const code = attempt(),
    wanted = objects.databases.takeWanted();
  if (!wanted && !isBusy(objects, code)) return code;
  return objects.whileOpen(connection, async () => {
    const loaded = wanted ? await objects.databases.load(wanted, attempt) : code;
    return retry(objects, connection, attempt, loaded);
  });
}
function forget(objects: SqliteObjects): void {
  objects.asked = objects.databases.slept = false;
}
/** Whether SQLite would wait for a lock; where two connections wait for each other it does not. */
const isBusy = ({ asked, databases }: SqliteObjects, code: number): boolean =>
  (asked || databases.slept) && (code & PRIMARY_CODE) === SqliteCode.Busy;

async function retry(
  objects: SqliteObjects,
  connection: Connection,
  attempt: () => number,
  first: number,
): Promise<number> {
  const began = performance.now();
  let code = first;
  for (let count = 0; ; count++) {
    objects.keep(connection);
    if (!isBusy(objects, code) || !(await waits(objects, connection, count, began))) return code;
    forget(objects);
    code = attempt();
  }
}
/** Waits for a lock to be given up; false when the connection has waited long enough. */
async function waits(
  objects: SqliteObjects,
  connection: Connection,
  count: number,
  began: number,
): Promise<boolean> {
  const { databases, host, asked } = objects,
    { releases } = databases,
    { handler, argument } = connection.busy;
  let until = performance.now() + TURN_MS;
  if (asked) {
    if (!(await host.callGuest(handler, [argument, count]))) return false;
  } else {
    const [timeout = 0] = pragma(objects, connection, "busy_timeout", 1).row;
    until = began + timeout;
    if (performance.now() >= until) return false;
  }
  const poll = (): number | undefined =>
    databases.releases !== releases || performance.now() >= until ? 1 : undefined;
  await databases.host.wait(endingBy(poll, until));
  return true;
}
