import { write32 } from "../../memory/guest-memory";
import { IOSPlatform } from "../platform";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { PAGE_BYTES, type Failure, type MappedMemory } from "./darwin-memory";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { Environment, environmentImports } from "./system/environment";
import { programImports } from "./system/program-imports";
import { ResourceLimits, rlimitImports } from "./rlimits";
import { sysctlImports } from "./sysctl/sysctl";
import { unameImports } from "./uname";

const DOMAIN_NAME = "";
const Sc = {
  ArgMax: 1,
  ChildMax: 2,
  ClockTicks: 3,
  GroupsMax: 4,
  OpenMax: 5,
  PageSize: 29,
  ProcessorsConfigured: 57,
  ProcessorsOnline: 58,
} as const;
const ARG_MAX = 262144;
const CLOCK_TICKS = 100;
const NGROUPS_MAX = 16;
const encoder = new TextEncoder();

export function darwinSystem(
  cpu: MappedMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
  executablePath = "",
): Record<string, GuestImport> {
  const limits = new ResourceLimits(),
    environment = new Environment(heap);
  const failure: Failure = (code) => {
    write32(cpu, errno(), code);
    return -1;
  };
  return {
    ...unameImports({ write: (p, b) => cpu.write(p, b), fail: failure }),
    _sysconf: (a) => {
      switch (a(0)) {
        case Sc.ArgMax:
          return ARG_MAX;
        case Sc.ChildMax:
          return 0; // No child process facility.
        case Sc.ClockTicks:
          return CLOCK_TICKS;
        case Sc.GroupsMax:
          return NGROUPS_MAX;
        case Sc.OpenMax:
          return limits.openFiles();
        case Sc.PageSize:
          return PAGE_BYTES;
        case Sc.ProcessorsConfigured:
        case Sc.ProcessorsOnline:
          return 1;
        default:
          return failure(Errno.Invalid);
      }
    },
    ...sysctlImports(cpu, executablePath.split("/").pop() ?? "", failure),
    ...rlimitImports(cpu, limits, failure),
    _getdtablesize: () => limits.openFiles(),
    ...environmentImports(cpu, environment, failure),
    ...programImports(cpu, heap, environment, executablePath),
    _getdomainname: (a) => {
      const bytes = encoder.encode(DOMAIN_NAME + "\0");
      if (!a(0)) return failure(Errno.BadAddress);
      cpu.write(a(0), bytes.subarray(0, a(1)));
      return a(1) < bytes.length ? failure(Errno.NameTooLong) : 0;
    },
    _gethostname: (a) => {
      const bytes = encoder.encode(IOSPlatform.NodeName + "\0");
      if (!a(0)) return failure(Errno.BadAddress);
      cpu.write(a(0), bytes.subarray(0, a(1)));
      return a(1) < bytes.length ? failure(Errno.NameTooLong) : 0;
    },
  };
}
