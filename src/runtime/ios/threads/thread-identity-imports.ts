import { readString, write32 } from "../../memory/guest-memory";
import { THREAD_PORT_BASE } from "../libc/mach/constants";
import type { GuestArguments } from "../objc/host";
import type { ThreadTable } from "./thread-table";
import { ThreadError, type ThreadCpu } from "./thread-types";

/** Darwin's MAXTHREADNAMESIZE leaves 63 characters and the terminator. */
const THREAD_NAME_BYTES = 64;
const CancelState = { Disable: 0, Enable: 1 } as const;
const CancelType = { Asynchronous: 0, Deferred: 2 } as const;
const Arg = { Third: 2 } as const;
const encoder = new TextEncoder();

interface ThreadInfo {
  name: Uint8Array;
  cancelState: number;
  cancelType: number;
}

/** Thread names, stack bounds, cancelability and concurrency level. */
export function identityImports(cpu: ThreadCpu, table: ThreadTable) {
  const infos = new Map<number, ThreadInfo>();
  let concurrency = 0;
  const info = (id: number): ThreadInfo => {
    let value = infos.get(id);
    if (!value) {
      for (const known of infos.keys()) if (!table.exists(known)) infos.delete(known);
      infos.set(
        id,
        (value = {
          name: new Uint8Array(),
          cancelState: CancelState.Enable,
          cancelType: CancelType.Deferred,
        }),
      );
    }
    return value;
  };
  const setCancel =
    (key: "cancelState" | "cancelType", valid: readonly number[]) =>
    (a: GuestArguments): number => {
      if (!valid.includes(a(0))) return ThreadError.Invalid;
      const current = info(table.current.id);
      if (a(1)) write32(cpu, a(1), current[key]);
      current[key] = a(0);
      return 0;
    };
  const bounds = (name: number) => {
    const thread = table.named(name);
    return thread && table.stackBounds(thread.id);
  };
  return {
    _pthread_get_stackaddr_np: (a: GuestArguments) => bounds(a(0))?.top ?? 0,
    _pthread_get_stacksize_np: (a: GuestArguments) => bounds(a(0))?.bytes ?? 0,
    _pthread_setname_np: (a: GuestArguments) => {
      if (!a(0)) return ThreadError.Invalid;
      info(table.current.id).name = encoder
        .encode(readString(cpu, a(0)))
        .slice(0, THREAD_NAME_BYTES - 1);
      return 0;
    },
    _pthread_getname_np: (a: GuestArguments) => {
      const thread = table.named(a(0));
      if (!thread) return ThreadError.NoSuchThread;
      if (!a(1)) return ThreadError.Invalid;
      if (!a(Arg.Third)) return 0;
      const bytes = info(thread.id).name.subarray(0, a(Arg.Third) - 1);
      cpu.write(a(1), Uint8Array.of(...bytes, 0));
      return 0;
    },
    _pthread_is_threaded_np: () => Number(table.threaded),
    _pthread_mach_thread_np: (a: GuestArguments) => {
      const thread = table.named(a(0));
      return thread ? THREAD_PORT_BASE + thread.id : 0;
    },
    _pthread_from_mach_thread_np: (a: GuestArguments) =>
      table.find(a(0) - THREAD_PORT_BASE)?.pointer ?? 0,
    _pthread_getconcurrency: () => concurrency,
    _pthread_setconcurrency: (a: GuestArguments) => {
      if ((a(0) | 0) < 0) return ThreadError.Invalid;
      concurrency = a(0);
      return 0;
    },
    _pthread_setcancelstate: setCancel("cancelState", Object.values(CancelState)),
    _pthread_setcanceltype: setCancel("cancelType", Object.values(CancelType)),
    // Nothing can cancel a thread (pthread_cancel is not provided), so this never acts.
    _pthread_testcancel: () => undefined,
    // fork always fails, so no registered handler can ever run.
    _pthread_atfork: () => 0,
  };
}
