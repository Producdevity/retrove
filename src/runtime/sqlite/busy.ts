import { endingBy } from "../ios/threads/timed-wait";
import type { Connection, SqliteObjects } from "./connections";
import { SqliteCode } from "./engine";
import type { InUse } from "./in-use";

/** How a connection waits for another one's lock: as a function of the app says, or for a time. */
export interface BusyRule {
  readonly handler: number;
  readonly argument: number;
  readonly timeout: number;
}
export const NEVER_WAITS: BusyRule = { handler: 0, argument: 0, timeout: 0 };
const PRIMARY_CODE = 0xff;
/** How long others get before a handler that did not sleep is asked again. */
const TURN_MS = 1;

/** A call into SQLite that may meet a lock. */
export interface LockedCall {
  readonly connection: Connection;
  /** Another connection the call uses, whose own rule counts for the locks it meets. */
  readonly source?: Connection;
  /** What the call works with. */
  readonly uses?: InUse;
  readonly attempt: () => number;
  /** Runs before anything the call uses goes away, without a code when the guest left the call. */
  readonly ended?: (code?: number) => void;
}
/**
 * Runs a call into SQLite. When it stops at another connection's lock, waits as the connection
 * asked for, while other threads run, and tries again; SQLite itself could only wait in vain.
 */
export function settle(objects: SqliteObjects, locked: LockedCall): number | Promise<number> {
  const { connection, uses, ended } = locked,
    call: LockedCall = {
      ...locked,
      attempt: () => {
        try {
          return objects.attempt(connection, locked.attempt);
        } catch (error) {
          ended?.();
          throw error;
        }
      },
    };
  objects.asked = 0;
  const code = call.attempt(),
    wanted = objects.databases.takeWanted();
  if (!wanted && !waiting(objects, call, code)) {
    ended?.(code);
    return code;
  }
  const work = async (): Promise<number> => {
    const loaded = wanted ? await objects.databases.load(wanted, call.attempt) : code,
      settled = await retry(objects, call, loaded);
    ended?.(settled);
    return settled;
  };
  return objects.whileOpen(connection, () => (uses ? uses.during(work) : work()));
}
/**
 * The connection that would wait for a lock. Where two wait for each other SQLite asks neither.
 */
function waiting(
  { asked }: SqliteObjects,
  { connection, source }: LockedCall,
  code: number,
): Connection | undefined {
  if (!asked || (code & PRIMARY_CODE) !== SqliteCode.Busy) return undefined;
  return source?.db === asked ? source : connection;
}
async function retry(objects: SqliteObjects, call: LockedCall, first: number): Promise<number> {
  const began = performance.now();
  let code = first;
  for (let count = 0; ; count++) {
    objects.keep(call.connection);
    const connection = waiting(objects, call, code);
    if (!connection || !(await waits(objects, connection.busy, count, began))) return code;
    objects.asked = 0;
    code = call.attempt();
  }
}
/** Waits for a lock to be given up; false when the connection has waited long enough. */
async function waits(
  { databases, host }: SqliteObjects,
  { handler, argument, timeout }: BusyRule,
  count: number,
  began: number,
): Promise<boolean> {
  const { releases } = databases;
  let until = began + timeout;
  if (handler) {
    if (!(await host.callGuest(handler, [argument, count]))) return false;
    until = performance.now() + TURN_MS;
  } else if (performance.now() >= until) return false;
  const poll = (): number | undefined =>
    databases.releases !== releases || performance.now() >= until ? 1 : undefined;
  await databases.host.wait(endingBy(poll, until));
  return true;
}
