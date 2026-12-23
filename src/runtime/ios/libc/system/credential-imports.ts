import { write32, type GuestMemory } from "../../../memory/guest-memory";
import { GuestProcess } from "../../platform";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { SystemImport } from "./types";

const MOBILE = 501;
const UNCHANGED = -1;
const OWN = 0;

/** Changing who the process is: an app may only keep the user, group and session it has. */
export function credentialImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const keep: SystemImport = (a) => (a(0) === MOBILE ? 0 : fail(Errno.NotPermitted));
  const keepPair: SystemImport = (a) => {
    const kept = (id: number): boolean => id === MOBILE || (id | 0) === UNCHANGED;
    return kept(a(0)) && kept(a(1)) ? 0 : fail(Errno.NotPermitted);
  };
  const denied: SystemImport = () => fail(Errno.NotPermitted);
  return {
    _setuid: keep,
    _setgid: keep,
    _seteuid: keep,
    _setegid: keep,
    _setreuid: keepPair,
    _setregid: keepPair,
    _setgroups: denied,
    _initgroups: denied,
    // The app already leads its session, which bars it from starting another or changing group.
    _setsid: denied,
    _setpgid: (a) =>
      a(0) === OWN || a(0) === GuestProcess.Identifier ? denied(a) : fail(Errno.NoSuchProcess),
  };
}
