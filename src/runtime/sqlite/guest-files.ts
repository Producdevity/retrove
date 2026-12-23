import { Errno } from "../ios/libc/files/errno";

export interface GuestLibc {
  /** A whole file as one commit left it, or an errno. */
  readonly readFile: (path: string) => Promise<Uint8Array | number>;
  /** Replaces a whole file, or none of it; returns an errno, 0 on success. */
  readonly replaceFile: (path: string, bytes: Uint8Array) => Promise<number>;
  /** The errno replacing the file would return, 0 when it can be written. */
  readonly checkWritable: (path: string) => Promise<number>;
}
export interface GuestFiles {
  /** Undefined when there is no such file; throws `UnreadableFile` for anything else. */
  readonly readFile: (path: string) => Promise<Uint8Array | undefined>;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly writable: (path: string) => Promise<boolean>;
}
export class UnreadableFile extends Error {}

/** Whole-file reads and writes whose paths resolve like the app's own. */
export function guestFiles(sys: GuestLibc): GuestFiles {
  return {
    async readFile(path) {
      const result = await sys.readFile(path);
      if (typeof result !== "number") return result;
      if (result === Errno.NoEntry) return undefined;
      throw new UnreadableFile(`Could not read database ${path} (errno ${result})`);
    },
    writable: async (path) => (await sys.checkWritable(path)) === 0,
    async writeFile(path, bytes) {
      const errno = await sys.replaceFile(path, bytes);
      if (errno) throw new Error(`Could not write database ${path} (errno ${errno})`);
    },
  };
}
