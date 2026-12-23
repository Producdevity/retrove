import { readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import { GuestProcess } from "../../platform";
import { uptime } from "../../threads/delayed-blocks";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { GuestHeap } from "../guest-imports";
import type { SystemImport } from "./types";

/** The unprivileged account iOS apps run as. */
const MOBILE = 501;
const LOGIN = "mobile";
const PARENT = 1;
const OWN = 0;
const ERANGE = 34;
const NICE_MIN = -20;
const NICE_MAX = 20;
const DEFAULT_UMASK = 0o22;
const PERMISSION_BITS = 0o777;
const Which = { Process: 0, Group: 1, User: 2 } as const;
/** Darwin's scheduling policies share one priority range. */
const SCHED = { Min: 15, Max: 47 } as const;
const NS_PER_US = 1000n;
const US_PER_SECOND = 1_000_000;
const NS_PER_TICK = 10_000_000n;
const RUSAGE_BYTES = 72;
const Rusage = { Self: 0, Children: -1, MaxResident: 16 } as const;
const Timeval = { Seconds: 0, Microseconds: 4 } as const;
const TMS_BYTES = 16;
const NO_TIME = 0n;
const Argument = { Value: 2 } as const;

interface Services {
  readonly cpu: GuestMemory;
  readonly heap: GuestHeap;
  readonly errno: ErrnoAddress;
  readonly exists: (fd: number) => boolean;
  readonly programName: string;
  readonly residentBytes: () => number;
}

/** User and process identity, process priority and resource accounting. */
export function identityImports(services: Services): Record<string, SystemImport> {
  return { ...processImports(services), ...accountingImports(services) };
}

function processImports(services: Services): Record<string, SystemImport> {
  const { cpu, heap, errno } = services;
  let nice = 0,
    umask = DEFAULT_UMASK,
    program = services.programName,
    programPointer = 0,
    loginPointer = 0;
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const ownProcess = (pid: number): boolean => pid === OWN || pid === GuestProcess.Identifier;
  const identifier = (pid: number): number =>
    ownProcess(pid) ? GuestProcess.Identifier : fail(Errno.NoSuchProcess);
  const targets = (which: number, who: number): boolean => {
    if (which === Which.Process) return ownProcess(who);
    if (which === Which.Group) return ownProcess(who);
    return who === OWN || who === MOBILE;
  };
  return {
    _getuid: () => MOBILE,
    _geteuid: () => MOBILE,
    _getgid: () => MOBILE,
    _getegid: () => MOBILE,
    _getppid: () => PARENT,
    _getpgrp: () => GuestProcess.Identifier,
    _getpgid: (a) => identifier(a(0)),
    _getsid: (a) => identifier(a(0)),
    _issetugid: () => 0,
    _getlogin: () => (loginPointer ||= heap.string(LOGIN)),
    _getlogin_r: (a) => {
      if (a(1) <= LOGIN.length) return ERANGE;
      cpu.write(a(0), new TextEncoder().encode(`${LOGIN}\0`));
      return 0;
    },
    _getprogname: () => (programPointer ||= heap.string(program)),
    _setprogname: (a) => {
      if (!a(0)) return;
      program = readString(cpu, a(0)).split("/").pop() ?? "";
      programPointer = 0;
    },
    _umask: (a) => {
      const previous = umask;
      umask = a(0) & PERMISSION_BITS;
      return previous;
    },
    _isatty: (a) => {
      write32(
        cpu,
        errno(),
        services.exists(a(0) | 0) ? Errno.InappropriateIoctl : Errno.BadDescriptor,
      );
      return 0;
    },
    _getpriority: (a) => {
      write32(cpu, errno(), 0);
      if (!targets(a(0), a(1))) return fail(Errno.NoSuchProcess);
      return nice;
    },
    _setpriority: (a) => {
      if (!targets(a(0), a(1))) return fail(Errno.NoSuchProcess);
      const value = Math.min(NICE_MAX, Math.max(NICE_MIN, a(Argument.Value) | 0));
      if (value < nice) return fail(Errno.Access);
      nice = value;
      return 0;
    },
    _nice: (a) => {
      write32(cpu, errno(), 0);
      const increment = a(0) | 0;
      if (increment < 0) return fail(Errno.NotPermitted);
      nice = Math.min(NICE_MAX, nice + increment);
      return nice;
    },
    _sched_get_priority_max: () => SCHED.Max,
    _sched_get_priority_min: () => SCHED.Min,
  };
}

function accountingImports(services: Services): Record<string, SystemImport> {
  const { cpu, errno } = services;
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  return {
    _getrusage: (a) => {
      const who = a(0) | 0;
      if (who !== Rusage.Self && who !== Rusage.Children) return fail(Errno.Invalid);
      if (!a(1)) return fail(Errno.BadAddress);
      const micros = who === Rusage.Self ? uptime() / NS_PER_US : NO_TIME;
      const bytes = new Uint8Array(RUSAGE_BYTES),
        view = new DataView(bytes.buffer);
      view.setUint32(Timeval.Seconds, Number(micros / BigInt(US_PER_SECOND)), true);
      view.setUint32(Timeval.Microseconds, Number(micros % BigInt(US_PER_SECOND)), true);
      if (who === Rusage.Self) view.setUint32(Rusage.MaxResident, services.residentBytes(), true);
      cpu.write(a(1), bytes);
      return 0;
    },
    _times: (a) => {
      const ticks = Number(uptime() / NS_PER_TICK);
      if (a(0)) {
        const bytes = new Uint8Array(TMS_BYTES);
        new DataView(bytes.buffer).setUint32(0, ticks, true);
        cpu.write(a(0), bytes);
      }
      return ticks;
    },
  };
}
