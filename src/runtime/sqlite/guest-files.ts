import { Errno } from "../ios/libc/files/errno";
import type { FileServices } from "../ios/libc/files/index";
import type { FileIdentity, FileReplacement } from "../ios/libc/files/whole-files";

/** Whole-file access to the app's files, which reports errnos. */
export type GuestLibc = Pick<
  FileServices,
  "readFile" | "replaceFile" | "identifyFile" | "replaceFiles"
>;
export interface GuestFiles {
  /** Undefined when there is no such file; throws `UnreadableFile` for anything else. */
  readonly readFile: (path: string) => Promise<Uint8Array | undefined>;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
}
/** The files SQLite databases are kept in. */
export interface DatabaseStorage {
  /**
   * The file a path leads to, undefined when there is none; `create` then makes an empty one if it
   * can. Throws `UnreadableFile` for what is not a readable file.
   */
  readonly identify: (path: string, create: boolean) => Promise<FileIdentity | undefined>;
  readonly read: (path: string) => Promise<Uint8Array | undefined>;
  /** Replaces files as one change and returns their new versions, undefined for a file that is gone. */
  readonly replace: (files: readonly FileReplacement[]) => Promise<(string | undefined)[]>;
}
export class UnreadableFile extends Error {}

function found<T>(path: string, result: T | number): T | undefined {
  if (typeof result !== "number") return result;
  if (result === Errno.NoEntry) return undefined;
  throw new UnreadableFile(`Could not read database ${path} (errno ${result})`);
}
/** Whole-file reads and writes whose paths resolve like the app's own. */
export function guestFiles(sys: Pick<GuestLibc, "readFile" | "replaceFile">): GuestFiles {
  return {
    readFile: async (path) => found(path, await sys.readFile(path)),
    async writeFile(path, bytes) {
      const errno = await sys.replaceFile(path, bytes);
      if (errno) throw new Error(`Could not write database ${path} (errno ${errno})`);
    },
  };
}
export function databaseStorage(
  sys: Pick<GuestLibc, "readFile" | "identifyFile" | "replaceFiles">,
): DatabaseStorage {
  return {
    identify: async (path, create) => found(path, await sys.identifyFile(path, create)),
    read: async (path) => found(path, await sys.readFile(path)),
    async replace(files) {
      const versions = await sys.replaceFiles(files);
      if (typeof versions !== "number") return versions;
      const paths = files.map((file) => file.path).join(", ");
      throw new Error(`Could not write database ${paths} (errno ${versions})`);
    },
  };
}
