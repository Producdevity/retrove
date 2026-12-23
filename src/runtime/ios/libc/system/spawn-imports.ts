import { readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { SystemImport } from "./types";

const POPEN_MODES = ["r", "w", "r+"];
const CLOSE_ON_EXEC = "e";
const EXEC_NAMES = [
  "_execve",
  "_execv",
  "_execvp",
  "_execvP",
  "_execl",
  "_execle",
  "_execlp",
] as const;

/** The app sandbox forbids creating or replacing processes, as on a device. */
export function spawnImports(cpu: GuestMemory, errno: ErrnoAddress): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const denied: SystemImport = () => fail(Errno.NotPermitted);
  const childless: SystemImport = () => fail(Errno.NoChild);
  const exec = Object.fromEntries(EXEC_NAMES.map((name) => [name, denied]));
  return {
    ...exec,
    _fork: denied,
    _vfork: denied,
    _popen: (a) => {
      const mode = a(1) ? readString(cpu, a(1)) : "";
      const base = mode.endsWith(CLOSE_ON_EXEC) ? mode.slice(0, -1) : mode;
      fail(POPEN_MODES.includes(base) ? Errno.NotPermitted : Errno.Invalid);
      return 0;
    },
    _pclose: () => fail(Errno.NoChild),
    // With no child to wait for, every wait ends at once.
    _wait: childless,
    _wait3: childless,
    _wait4: childless,
    _waitpid: childless,
    _waitid: childless,
  };
}
