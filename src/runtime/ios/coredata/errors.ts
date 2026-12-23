import { ErrorCode, SQLITE_ERROR_DOMAIN } from "./constants";
import type { CdHost } from "./host";
import { SqlError } from "./store/database";
import { LayoutMismatch } from "./store/schema";

const REASON = "reason";
export type ErrorInfo = readonly (readonly [string, number])[];

/** A failure the framework reports through an NSError. */
export class CoreDataError extends Error {
  constructor(
    readonly code: number,
    readonly reason: string,
    /** Guest objects for the error's userInfo. */
    readonly info: ErrorInfo = [],
  ) {
    super(reason);
  }
}
/** An NSError the app's own code returned. */
export class ReportedError extends Error {
  constructor(readonly pointer: number) {
    super("Core Data error");
  }
}
/** The guest error for a failure of Core Data itself; anything else is thrown on. */
export function guestError(host: CdHost, failure: unknown): number | Promise<number> {
  if (failure instanceof ReportedError) return failure.pointer;
  if (failure instanceof CoreDataError)
    return host.error(failure.code, [
      ...(failure.reason ? ([[REASON, host.string(failure.reason)]] as const) : []),
      ...failure.info,
    ]);
  if (failure instanceof LayoutMismatch)
    return host.error(ErrorCode.IncompatibleSchema, [[REASON, host.string(failure.message)]]);
  if (failure instanceof SqlError)
    return host.error(ErrorCode.FileCorrupt, [
      [SQLITE_ERROR_DOMAIN, host.number(failure.code)],
      [REASON, host.string(failure.message)],
    ]);
  throw failure;
}
/** Runs `work`; when it fails, stores the error at `address` and returns 0. */
export async function reporting<Result>(
  host: CdHost,
  address: number,
  work: () => Result | Promise<Result>,
): Promise<Result | number> {
  try {
    return await work();
  } catch (failure) {
    host.report(address, await guestError(host, failure));
    return 0;
  }
}
