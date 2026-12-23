import type { GuestArguments } from "../objc/host";
import type { ThreadControl } from "./thread-control";
import type { ThreadTable } from "./thread-table";
import { asWait, KernReturn, type ThreadWait } from "./thread-types";
import { endingBy } from "./timed-wait";

const Arg = { Third: 2 } as const;
/** SWITCH_OPTION_NONE, _DEPRESS and _WAIT. */
const Switch = { None: 0, Depress: 1, Wait: 2 } as const;

/** Lets the other threads run once. */
function yielded(table: ThreadTable, value: number): ThreadWait {
  const thread = table.workers.get(table.current.id);
  let passed = false;
  const poll = (): number | undefined => {
    // The scheduler asks after the thread's turn, when others had theirs.
    if (passed || thread?.running === false) return value;
    passed = true;
    return undefined;
  };
  return { wait: endingBy(poll, performance.now()) };
}

/** The calls that give the processor away, and pthread_create_suspended_np. */
export function schedulingImports(
  table: ThreadTable,
  control: ThreadControl,
  create: (a: GuestArguments, suspended: boolean) => number,
) {
  return {
    _pthread_yield_np: () => yielded(table, 0),
    _sched_yield: () => yielded(table, 0),
    /** Whether another thread was ready to run. */
    _swtch: () => yielded(table, Number(table.running)),
    _swtch_pri: () => yielded(table, Number(table.running)),
    _thread_switch: (a: GuestArguments) => {
      const option = a(1);
      if (option !== Switch.Wait)
        return option === Switch.None || option === Switch.Depress
          ? yielded(table, 0)
          : KernReturn.InvalidArgument;
      const at = performance.now() + a(Arg.Third);
      return asWait(
        endingBy(() => (performance.now() >= at ? 0 : undefined), at),
        () => 0,
      );
    },
    _pthread_create_suspended_np: (a: GuestArguments) => {
      const status = create(a, true),
        thread = status ? undefined : control.newest();
      if (thread) control.suspend(thread);
      return status;
    },
  };
}
