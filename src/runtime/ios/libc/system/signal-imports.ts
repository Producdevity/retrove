import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { GuestProcess } from "../../platform";
import { Errno } from "../bsd-errno";
import type { GuestHeap } from "../guest-imports";
import {
  Disposition,
  Signal,
  SignalTable,
  signalBit,
  validSignal,
  MAX_SIGNAL,
} from "./signal-table";
import type { CallGuest, SystemImport } from "./types";

const SIGNAL_ERROR = Disposition.Error;
const RESTART = 0x2;
const Argument = { Old: 2 } as const;
const How = { Block: 1, Unblock: 2, SetMask: 3 } as const;
const Action = { Handler: 0, Mask: 4, Flags: 8 } as const;
const ALL_SIGNALS = 0xffffffff;
const OWN_GROUP = 0;
const ALL_PROCESSES = -1;
const ErrnoValue = { Perm: Errno.NotPermitted, Search: Errno.NoSuchProcess } as const;

interface Services {
  readonly cpu: GuestMemory;
  readonly heap: GuestHeap;
  readonly errno: number;
  readonly callGuest: CallGuest;
  readonly threadID: () => number;
  readonly threadExists: (id: number) => boolean;
}

/** sigset_t manipulation: a 32-bit mask with bit n-1 for signal n. */
function setImports(
  cpu: GuestMemory,
  fail: (code: number) => number,
): Record<string, SystemImport> {
  const edit = (change: (set: number, bit: number) => number) => (a: (n: number) => number) => {
    if (!validSignal(a(1))) return fail(Errno.Invalid);
    write32(cpu, a(0), change(read32(cpu, a(0)), signalBit(a(1))));
    return 0;
  };
  return {
    _sigemptyset: (a) => {
      write32(cpu, a(0), 0);
      return 0;
    },
    _sigfillset: (a) => {
      write32(cpu, a(0), ALL_SIGNALS);
      return 0;
    },
    _sigaddset: edit((set, bit) => set | bit),
    _sigdelset: edit((set, bit) => set & ~bit),
    _sigismember: (a) =>
      validSignal(a(1)) ? Number((read32(cpu, a(0)) & signalBit(a(1))) !== 0) : fail(Errno.Invalid),
  };
}

function maskImports({ cpu, errno }: Services, table: SignalTable): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno, code);
    return -1;
  };
  const change = async (how: number, set: number): Promise<boolean> => {
    const current = table.mask;
    if (how === How.Block) await table.update(current | set);
    else if (how === How.Unblock) await table.update(current & ~set);
    else if (how === How.SetMask) await table.update(set);
    else return false;
    return true;
  };
  const apply = async (a: (n: number) => number): Promise<boolean> => {
    const old = table.mask;
    if (a(Argument.Old)) write32(cpu, a(Argument.Old), old);
    return a(1) ? change(a(0), read32(cpu, a(1))) : true;
  };
  return {
    _sigprocmask: async (a) => ((await apply(a)) ? 0 : fail(Errno.Invalid)),
    _pthread_sigmask: async (a) => ((await apply(a)) ? 0 : Errno.Invalid),
    _sigpending: (a) => {
      if (!a(0)) return fail(Errno.BadAddress);
      write32(cpu, a(0), table.pending);
      return 0;
    },
    _sigblock: async (a) => {
      const old = table.mask;
      await table.update(old | a(0));
      return old;
    },
    _sigsetmask: async (a) => {
      const old = table.mask;
      await table.update(a(0));
      return old;
    },
    _sighold: async (a) => {
      if (!validSignal(a(0))) return fail(Errno.Invalid);
      await table.update(table.mask | signalBit(a(0)));
      return 0;
    },
    _sigrelse: async (a) => {
      if (!validSignal(a(0))) return fail(Errno.Invalid);
      await table.update(table.mask & ~signalBit(a(0)));
      return 0;
    },
  };
}

function actionImports({ cpu, errno }: Services, table: SignalTable): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno, code);
    return -1;
  };
  const catchable = (number: number): boolean =>
    validSignal(number) && number !== Signal.Kill && number !== Signal.Stop;
  const install = (number: number, handler: number, flags: number, mask = 0): number => {
    const previous = table.action(number).handler;
    table.setAction(number, { handler, mask, flags });
    return previous;
  };
  const legacy: SystemImport = (a) => {
    if (!catchable(a(0)) || a(1) === SIGNAL_ERROR) {
      write32(cpu, errno, Errno.Invalid);
      return SIGNAL_ERROR;
    }
    return install(a(0), a(1), RESTART);
  };
  return {
    _sigaction: (a) => {
      const number = a(0);
      if (!validSignal(number) || (a(1) && !catchable(number))) return fail(Errno.Invalid);
      const previous = table.action(number);
      if (a(1))
        install(
          number,
          read32(cpu, a(1) + Action.Handler),
          read32(cpu, a(1) + Action.Flags),
          read32(cpu, a(1) + Action.Mask),
        );
      if (a(Argument.Old)) {
        write32(cpu, a(Argument.Old) + Action.Handler, previous.handler);
        write32(cpu, a(Argument.Old) + Action.Mask, previous.mask);
        write32(cpu, a(Argument.Old) + Action.Flags, previous.flags);
      }
      return 0;
    },
    _signal: legacy,
    _bsd_signal: legacy,
    _sigset: legacy,
    _sigignore: (a) => {
      if (!catchable(a(0))) return fail(Errno.Invalid);
      install(a(0), Disposition.Ignore, 0);
      return 0;
    },
    _siginterrupt: (a) => {
      if (!validSignal(a(0))) return fail(Errno.Invalid);
      const current = table.action(a(0));
      table.setAction(a(0), {
        ...current,
        flags: a(1) ? current.flags & ~RESTART : current.flags | RESTART,
      });
      return 0;
    },
  };
}

/** Signals, masks and kill: the only process a guest can signal is itself. */
export function signalImports(services: Services): Record<string, SystemImport> {
  const { cpu, errno, heap, callGuest, threadID, threadExists } = services;
  const table = new SignalTable(cpu, heap, callGuest, threadID);
  const fail = (code: number): number => {
    write32(cpu, errno, code);
    return -1;
  };
  const kill = async (pid: number, number: number): Promise<number> => {
    if (number < 0 || number > MAX_SIGNAL) return fail(Errno.Invalid);
    if (pid === ALL_PROCESSES) return fail(ErrnoValue.Perm);
    const target = pid < 0 ? -pid : pid;
    if (pid !== OWN_GROUP && target !== GuestProcess.Identifier) return fail(ErrnoValue.Search);
    if (number) await table.deliver(number);
    return 0;
  };
  return {
    ...setImports(cpu, fail),
    ...maskImports(services, table),
    ...actionImports(services, table),
    _getpid: () => GuestProcess.Identifier,
    _kill: (a) => kill(a(0) | 0, a(1) | 0),
    _killpg: (a) => ((a(0) | 0) === 1 ? fail(Errno.Invalid) : kill(-(a(0) | 0), a(1) | 0)),
    _raise: async (a) => {
      if (!validSignal(a(0))) return fail(Errno.Invalid);
      await table.deliver(a(0));
      return 0;
    },
    _pthread_kill: async (a) => {
      if (!threadExists(a(0))) return ErrnoValue.Search;
      if (a(1) > MAX_SIGNAL) return Errno.Invalid;
      if (a(1)) await table.deliver(a(1));
      return 0;
    },
  };
}
