import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { SystemImport } from "../system/types";
import { Kern } from "./constants";

const Arg = { Thread: 0, Flavour: 1, Buffer: 2, Count: 3 } as const;
const POLICY_TIMESHARE = 1;
const RunState = { Running: 1, Stopped: 2 } as const;
/** The priority pthread_getschedparam reports too, and the highest one user threads can have. */
const Priority = { Default: 31, Maximum: 63 } as const;

interface InfoFlavour {
  readonly count: number;
  readonly fill: (thread: number, suspensions: number) => Readonly<Record<number, number>>;
}
const Basic = { Policy: 5, RunState: 6, Suspensions: 8 } as const;
const Timeshare = { Maximum: 0, Base: 1, Current: 2 } as const;
const Identifier = { ThreadId: 0 } as const;
const FLAVOURS: Readonly<Record<number, InfoFlavour>> = {
  // THREAD_BASIC_INFO
  3: {
    count: 10,
    fill: (_, suspensions) => ({
      [Basic.Policy]: POLICY_TIMESHARE,
      [Basic.RunState]: suspensions ? RunState.Stopped : RunState.Running,
      [Basic.Suspensions]: suspensions,
    }),
  },
  // THREAD_IDENTIFIER_INFO
  4: { count: 6, fill: (thread) => ({ [Identifier.ThreadId]: thread }) },
  // THREAD_SCHED_TIMESHARE_INFO
  10: {
    count: 5,
    fill: () => ({
      [Timeshare.Maximum]: Priority.Maximum,
      [Timeshare.Base]: Priority.Default,
      [Timeshare.Current]: Priority.Default,
    }),
  },
};
/** Policies no thread uses: the kernel answers their flavours with an invalid policy. */
const UNUSED_POLICIES: readonly number[] = Object.values({ RoundRobin: 11, Fifo: 12 });
const KERN_INVALID_POLICY = 28;

/** thread_info for the task's own threads, all of which time-share the one processor. */
export function threadInfoImports(
  cpu: GuestMemory,
  threadOf: (port: number) => number | undefined,
  suspensions: (thread: number) => number,
): Record<string, SystemImport> {
  return {
    _thread_info: (a) => {
      const thread = threadOf(a(Arg.Thread)),
        flavour = FLAVOURS[a(Arg.Flavour)];
      if (thread === undefined) return Kern.InvalidArgument;
      if (UNUSED_POLICIES.includes(a(Arg.Flavour))) return KERN_INVALID_POLICY;
      if (!flavour || read32(cpu, a(Arg.Count)) < flavour.count) return Kern.InvalidArgument;
      const words = flavour.fill(thread, suspensions(thread));
      for (let index = 0; index < flavour.count; index++)
        write32(cpu, a(Arg.Buffer) + index * WORD_BYTES, words[index] ?? 0);
      write32(cpu, a(Arg.Count), flavour.count);
      return 0;
    },
  };
}
