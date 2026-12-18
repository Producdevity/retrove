import { read32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import type { DispatchCpu } from "./dispatch-context";
import type { InlineCalls } from "./dispatch-inline";
import { ThreadError } from "./thread-types";

/** _PTHREAD_ONCE_SIG_init: the first word of PTHREAD_ONCE_INIT. */
const ONCE_SIGNATURE = 0x30b1bcba;
/** The control's second word is the state dispatch_once keeps: unset, pending or done. */
const STATE_OFFSET = 4;
const NO_ARGUMENT = 0;
const Arg = { Control: 0, Routine: 1 } as const;

/** pthread_once, run by the same inline-call machinery as dispatch_once. */
export function pthreadOnceImports(
  cpu: DispatchCpu,
  inline: InlineCalls,
): Record<string, GuestImport> {
  return {
    _pthread_once: async (a) => {
      const control = a(Arg.Control),
        routine = a(Arg.Routine);
      if (!control || !routine || read32(cpu, control) !== ONCE_SIGNATURE)
        return ThreadError.Invalid;
      const result = await inline.once(control + STATE_OFFSET, routine, NO_ARGUMENT);
      return result ?? 0;
    },
  };
}
