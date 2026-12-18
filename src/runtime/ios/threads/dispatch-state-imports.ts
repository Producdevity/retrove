import { read32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { dispatchTime, dispatchWalltime, wideArgument } from "./delayed-blocks";
import { queueAt, type DispatchContext } from "./dispatch-context";

type Args = (index: number) => number;
const Specific = { Queue: 0, Key: 1, Context: 2, Destructor: 3 } as const;
const TIME_DELTA = 2;
const Timespec = { Seconds: 0, Nanoseconds: 4 } as const;
const NANOSECONDS_PER_SECOND = 1_000_000_000n;

/** Queue-specific values, dispatch times and dispatch_debug. */
export function stateImports(context: DispatchContext): Record<string, GuestImport> {
  const { scheduler, cpu, nested } = context;
  const setSpecific = async (a: Args): Promise<void> => {
    const queue = queueAt(context, a(Specific.Queue)),
      key = a(Specific.Key),
      old = queue.specific.get(key);
    if (a(Specific.Context))
      queue.specific.set(key, { value: a(Specific.Context), destructor: a(Specific.Destructor) });
    else queue.specific.delete(key);
    if (old?.destructor && old.value) await nested(old.destructor, [old.value]);
  };
  const currentSpecific = (key: number): number => {
    for (const link of scheduler.currentQueue().chain()) {
      const found = link.specific.get(key);
      if (found) return found.value;
    }
    return 0;
  };
  return {
    _dispatch_queue_set_specific: setSpecific,
    _dispatch_queue_get_specific: (a) =>
      queueAt(context, a(Specific.Queue)).specific.get(a(Specific.Key))?.value ?? 0,
    _dispatch_get_specific: (a) => currentSpecific(a(0)),
    _dispatch_time: (a) => dispatchTime(wideArgument(a, 0), wideArgument(a, TIME_DELTA)),
    _dispatch_walltime: (a) => {
      const at = a(0);
      const instant = at
        ? BigInt(read32(cpu, at + Timespec.Seconds) | 0) * NANOSECONDS_PER_SECOND +
          BigInt(read32(cpu, at + Timespec.Nanoseconds) | 0)
        : undefined;
      return dispatchWalltime(instant, wideArgument(a, TIME_DELTA));
    },
    _dispatch_debug: () => undefined,
    _dispatch_debugv: () => undefined,
  };
}
