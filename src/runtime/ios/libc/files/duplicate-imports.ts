import type { GuestImport } from "../guest-imports";
import { FIRST_FILE_DESCRIPTOR, Open } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { openFile } from "./open";
import { closeDescriptor } from "./transfer";

/** Darwin's default RLIMIT_NOFILE soft limit for an iOS process. */
const DESCRIPTOR_LIMIT = 256;
const CREATE_FLAGS = Open.WriteOnly | Open.Create | Open.Truncate;

/** The descriptor must be an open file, not an inherited standard stream the host owns. */
function duplicable(fs: FileSystem, fd: number) {
  if (fs.isStandard(fd)) raise(Errno.NotSupported);
  return fs.fdFor(fd);
}

function lowestFree(fs: FileSystem): number {
  for (let fd = FIRST_FILE_DESCRIPTOR; fd < DESCRIPTOR_LIMIT; fd++) if (!fs.fds.has(fd)) return fd;
  return raise(Errno.TooManyFiles);
}

/** dup, dup2 and creat. Duplicates share one open file description: offset and status flags. */
export function duplicateImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _dup: checked((a) => {
      const file = duplicable(fs, a(0)),
        fd = lowestFree(fs);
      file.shares = (file.shares ?? 0) + 1;
      fs.fds.set(fd, file);
      return fd;
    }),
    _dup2: checked(async (a) => {
      const file = duplicable(fs, a(0)),
        target = a(1);
      if (target < 0 || target >= DESCRIPTOR_LIMIT) raise(Errno.BadDescriptor);
      if (target === a(0)) return target;
      if (fs.fds.has(target)) await closeDescriptor(fs, target);
      file.shares = (file.shares ?? 0) + 1;
      fs.fds.set(target, file);
      fs.closedStandard.delete(target);
      return target;
    }),
    _creat: checked((a) => openFile(fs, a(0), CREATE_FLAGS), -1, "creat"),
  };
}
