const LOCKED = "NoModificationAllowedError";
/** What Safari 27 calls a locked file; elsewhere it also uses the name for other failures. */
const LOCKED_IN_SAFARI = "InvalidStateError";
const ATTEMPTS = 10;
const WAIT_MS = 100;

/** Someone else is writing the file. */
export function isLocked(error: unknown): boolean {
  return error instanceof DOMException && error.name === LOCKED;
}
/** Opens a file for writing; an earlier page can hold it for a moment longer than it lives. */
export async function openLocked<T>(open: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await open();
    } catch (error) {
      const held = error instanceof DOMException && [LOCKED, LOCKED_IN_SAFARI].includes(error.name);
      if (!held) throw error;
      if (attempt === ATTEMPTS) throw new DOMException(error.message, LOCKED);
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    }
  }
}
