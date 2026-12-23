import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import { GuestProcess } from "../../platform";
import type { ThreadControl } from "../../threads/thread-control";
import type { ThreadCpu } from "../../threads/thread-types";
import { Errno } from "../bsd-errno";
import type { SystemImport, SystemValue } from "../system/types";
import type { SignalDelivery } from "./delivery";
import { ActionFlag, Disposition, MAX_SIGNAL, Signal, signalBit, validSignal } from "./table";
import type { SignalTable } from "./table";

const Argument = { Old: 2 } as const;
const How = { Block: 1, Unblock: 2, SetMask: 3 } as const;
const Action = { Handler: 0, Mask: 4, Flags: 8 } as const;
const ALL_SIGNALS = 0xffffffff;
const OWN_GROUP = 0;
const ALL_PROCESSES = -1;

export interface SignalServices {
  readonly cpu: ThreadCpu;
  readonly errno: number;
  readonly control: ThreadControl;
  readonly table: SignalTable;
  readonly delivery: SignalDelivery;
}
export type Fail = (code: number) => number;

/** sigset_t manipulation: a 32-bit mask with bit n-1 for signal n. */
export function setImports(cpu: ThreadCpu, fail: Fail): Record<string, SystemImport> {
  const edit = (change: (set: number, bit: number) => number) => (a: GuestArguments) => {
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

export function maskImports(services: SignalServices, fail: Fail): Record<string, SystemImport> {
  const { cpu, table, delivery, control } = services;
  const masked = (): number => table.mask(control.current.id);
  /** Changes the mask, then delivers what the change unblocked. */
  const replace = (mask: number, value: number): SystemValue => {
    table.setMask(control.current.id, mask);
    return delivery.settle(value);
  };
  const change = (a: GuestArguments, refused: () => number): SystemValue => {
    const old = masked(),
      set = a(1) ? read32(cpu, a(1)) : 0;
    const next = { [How.Block]: old | set, [How.Unblock]: old & ~set, [How.SetMask]: set }[a(0)];
    if (a(Argument.Old)) write32(cpu, a(Argument.Old), old);
    if (!a(1)) return 0;
    return next === undefined ? refused() : replace(next, 0);
  };
  const one =
    (edit: (mask: number, bit: number) => number): SystemImport =>
    (a) =>
      validSignal(a(0)) ? replace(edit(masked(), signalBit(a(0))), 0) : fail(Errno.Invalid);
  return {
    _sigprocmask: (a) => change(a, () => fail(Errno.Invalid)),
    _pthread_sigmask: (a) => change(a, () => Errno.Invalid),
    _sigpending: (a) => {
      if (!a(0)) return fail(Errno.BadAddress);
      write32(cpu, a(0), table.pending(control.current.id));
      return 0;
    },
    _sigblock: (a) => replace(masked() | a(0), masked()),
    _sigsetmask: (a) => replace(a(0), masked()),
    _sighold: one((mask, bit) => mask | bit),
    _sigrelse: one((mask, bit) => mask & ~bit),
  };
}

export function actionImports(
  { cpu, errno, table }: SignalServices,
  fail: Fail,
): Record<string, SystemImport> {
  const catchable = (number: number): boolean =>
    validSignal(number) && number !== Signal.Kill && number !== Signal.Stop;
  const install = (number: number, handler: number, flags: number, mask = 0): number => {
    const previous = table.action(number).handler;
    table.setAction(number, { handler, mask, flags });
    return previous;
  };
  const legacy: SystemImport = (a) => {
    if (!catchable(a(0)) || a(1) === Disposition.Error) {
      write32(cpu, errno, Errno.Invalid);
      return Disposition.Error;
    }
    return install(a(0), a(1), ActionFlag.Restart);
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
        flags: a(1) ? current.flags & ~ActionFlag.Restart : current.flags | ActionFlag.Restart,
      });
      return 0;
    },
  };
}

/** kill, raise and pthread_kill: the only process a guest can signal is itself. */
export function sendImports(
  { control, delivery }: SignalServices,
  fail: Fail,
): Record<string, SystemImport> {
  const kill = (pid: number, number: number): SystemValue => {
    if (number < 0 || number > MAX_SIGNAL) return fail(Errno.Invalid);
    if (pid === ALL_PROCESSES) return fail(Errno.NotPermitted);
    if (pid !== OWN_GROUP && Math.abs(pid) !== GuestProcess.Identifier)
      return fail(Errno.NoSuchProcess);
    return number ? delivery.sendProcess(number) : 0;
  };
  return {
    _kill: (a) => kill(a(0) | 0, a(1) | 0),
    _killpg: (a) => ((a(0) | 0) === 1 ? fail(Errno.Invalid) : kill(-(a(0) | 0), a(1) | 0)),
    _raise: (a) => (validSignal(a(0)) ? delivery.send(control.current, a(0)) : fail(Errno.Invalid)),
    _pthread_kill: (a) => {
      const thread = control.find(a(0));
      if (!thread) return Errno.NoSuchProcess;
      if (a(1) > MAX_SIGNAL) return Errno.Invalid;
      return a(1) ? delivery.send(thread, a(1)) : 0;
    },
  };
}

/** sigsuspend and its relatives, which wait for a signal. */
export function waitImports(
  { cpu, table, delivery, control }: SignalServices,
  fail: Fail,
): Record<string, SystemImport> {
  /** Waits under `mask` until a handler ran, which always counts as an interrupted call. */
  const suspend = (mask: number): SystemValue => {
    delivery.replaceMask(mask);
    const settled = delivery.settle(fail(Errno.Interrupted));
    if (typeof settled !== "number") return settled;
    const wait = Object.assign((): undefined => undefined, { interrupted: () => -1 });
    return { wait };
  };
  return {
    _sigsuspend: (a) => suspend(read32(cpu, a(0))),
    _sigpause: (a) => suspend(a(0)),
    _pause: () => suspend(table.mask(control.current.id)),
    _sigwait: (a) => {
      const set = read32(cpu, a(0)),
        out = a(1),
        { id } = control.current;
      if (!set) return Errno.Invalid;
      const wait = (): number | undefined => {
        const number = table.take(id, set);
        if (!number) return undefined;
        write32(cpu, out, number);
        return 0;
      };
      return wait() ?? { wait };
    },
  };
}
