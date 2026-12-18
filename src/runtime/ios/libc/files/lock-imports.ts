import type { GuestImport } from "../guest-imports";
import { Errno, raise } from "./errno";
import { Open } from "./constants";
import type { FileSystem } from "./file-system";
import type { FileLock, OpenFile } from "./types";

const Operation = { Shared: 1, Exclusive: 2, NoBlock: 4, Unlock: 8 } as const;
const Region = { Unlock: 0, Lock: 1, TryLock: 2, Test: 3 } as const;

function lockKey(file: OpenFile): string {
  if (file.inode !== undefined) return `save:${file.inode}`;
  if (file.bundle !== undefined) return `bundle:${file.bundle}`;
  return raise(Errno.NotSupported);
}

function conflicts(fs: FileSystem, file: OpenFile, wanted: FileLock): boolean {
  for (const [other, held] of fs.locks)
    if (other !== file && held.key === wanted.key && (held.exclusive || wanted.exclusive))
      return true;
  return false;
}

/** flock is advisory and per open file; a blocked caller polls until the holder lets go. */
function flock(fs: FileSystem, fd: number, operation: number) {
  const file = fs.fdFor(fd);
  const kind = operation & ~Operation.NoBlock;
  if (kind === Operation.Unlock) {
    fs.locks.delete(file);
    return 0;
  }
  if (kind !== Operation.Shared && kind !== Operation.Exclusive) raise(Errno.Invalid);
  const wanted: FileLock = { key: lockKey(file), exclusive: kind === Operation.Exclusive };
  const grant = (): number => {
    fs.locks.set(file, wanted);
    return 0;
  };
  if (!conflicts(fs, file, wanted)) return grant();
  if (operation & Operation.NoBlock) raise(Errno.WouldBlock);
  return {
    wait: () => {
      if (!fs.fds.has(fd)) return -1;
      return conflicts(fs, file, wanted) ? undefined : grant();
    },
  };
}

/** One process owns every descriptor, so POSIX record locks never conflict; only the access mode is checked. */
function lockf(fs: FileSystem, fd: number, command: number): number {
  const file = fs.fdFor(fd);
  if (command === Region.Test || command === Region.Unlock) return 0;
  if (command !== Region.Lock && command !== Region.TryLock) raise(Errno.Invalid);
  if (file.mode === Open.ReadOnly) raise(Errno.BadDescriptor);
  return 0;
}

export function lockImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _flock: checked((a) => flock(fs, a(0), a(1))),
    _lockf: checked((a) => lockf(fs, a(0), a(1))),
  };
}
