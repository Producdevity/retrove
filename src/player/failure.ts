import { errorMessage } from "../domain/validation";
import { DownloadError } from "../pwa/kept-files";
import { UnsupportedExecutable } from "../runtime/ios/macho/format";
import { SavesInUse } from "../runtime/storage/saves-in-use";

/** The game or the runtime stopped while it ran, as opposed to never getting to run. */
export class GameFailure extends Error {
  override readonly name = "GameFailure";
}

/** An error and everything that led to it. */
export function causesOf(error: unknown): unknown[] {
  const causes: unknown[] = [];
  for (
    let current = error;
    current && !causes.includes(current);
    current = current instanceof Error ? current.cause : undefined
  )
    causes.push(current);
  return causes;
}

/** A full disk, a lost connection, a closed page, and an app file that can no longer be read. */
const DEVICE_ERRORS = new Set([
  "QuotaExceededError",
  "NS_ERROR_DOM_QUOTA_REACHED",
  "NetworkError",
  "AbortError",
  "NotReadableError",
]);
/** Browsers give these no type of their own, and errors from a worker arrive as text. */
const DEVICE_MESSAGES = [
  /dynamically imported module|Importing a module script failed/iu,
  /^(?:TypeError: )?(?:Failed to fetch|Load failed|NetworkError when attempting to fetch)/u,
  /fetching of the wasm failed/u,
  /^WebGL (?:is )?unavailable|^WebGL 1 context is unavailable/u,
  /^Encrypted ZIP entry/u,
];
function outsideGame(cause: unknown): boolean {
  if (
    cause instanceof UnsupportedExecutable ||
    cause instanceof DownloadError ||
    cause instanceof SavesInUse
  )
    return true;
  if (cause instanceof Error && DEVICE_ERRORS.has(cause.name)) return true;
  const message = errorMessage(cause);
  return DEVICE_MESSAGES.some((pattern) => pattern.test(message));
}
/** Marks what ended a running game; an error from outside it stays what it was. */
export function gameFailure(error: unknown): unknown {
  return causesOf(error).some((cause) => cause instanceof GameFailure || outsideGame(cause))
    ? error
    : new GameFailure(errorMessage(error), { cause: error });
}

/** Whether a failure is worth a report: the game got to run, and nothing outside it went wrong. */
export function isCrash(error: unknown): boolean {
  const causes = causesOf(error);
  return causes.some((cause) => cause instanceof GameFailure) && !causes.some(outsideGame);
}
