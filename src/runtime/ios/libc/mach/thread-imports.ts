import { read32, write32 } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { ThreadControl } from "../../threads/thread-control";
import {
  readThreadState,
  THREAD_STATE_WORDS,
  VFP_STATE_WORDS,
  writeThreadState,
} from "../../threads/thread-state";
import type { GuestThread, ThreadCpu } from "../../threads/thread-types";
import { PAGE_BYTES } from "../darwin-memory";
import type { SystemImport, SystemValue } from "../system/types";
import { Kern, TASK_PORT, THREAD_PORT_BASE } from "./constants";
import type { Mappings } from "./memory";

const Arg = { Thread: 0, Flavour: 1, State: 2, Count: 3 } as const;
const List = { Task: 0, Threads: 1, Count: 2 } as const;
/** ARM_EXCEPTION_STATE: the exception, fault status and fault address of the last fault. */
const EXCEPTION_STATE_WORDS = 3;

interface Flavour {
  readonly words: number;
  readonly read: (cpu: ThreadCpu) => Uint32Array;
  readonly write?: (cpu: ThreadCpu, words: Uint32Array) => unknown;
}
const FLAVOURS: Readonly<Record<number, Flavour>> = {
  // ARM_THREAD_STATE
  1: { words: THREAD_STATE_WORDS, read: readThreadState, write: writeThreadState },
  // ARM_VFP_STATE
  2: {
    words: VFP_STATE_WORDS,
    read: (cpu) => cpu.readVfp(),
    write: (cpu, words) => cpu.writeVfp(words),
  },
  // ARM_EXCEPTION_STATE
  3: { words: EXCEPTION_STATE_WORDS, read: () => new Uint32Array(EXCEPTION_STATE_WORDS) },
};

export interface MachThreadServices {
  readonly cpu: ThreadCpu;
  readonly control: ThreadControl;
  readonly mappings: Mappings;
  readonly threadOf: (port: number) => number | undefined;
  /** Counts one more reference to a port name the guest was given. */
  readonly retain: (name: number) => number;
}

/** Mach calls by which one thread of the task stops another and works on its registers. */
export function machThreadImports(services: MachThreadServices): Record<string, SystemImport> {
  const { cpu, control, threadOf } = services;
  const thread =
    (body: (thread: GuestThread, a: GuestArguments) => SystemValue): SystemImport =>
    (a) => {
      const id = threadOf(a(Arg.Thread)),
        found = id === undefined ? undefined : control.find(id);
      return found ? body(found, a) : Kern.SendInvalidDest;
    };
  const getState = thread((target, a) => {
    const flavour = FLAVOURS[a(Arg.Flavour)],
      [state, count] = [a(Arg.State), a(Arg.Count)];
    if (!flavour || read32(cpu, count) < flavour.words) return Kern.InvalidArgument;
    const read = (): number => {
      flavour.read(cpu).forEach((word, n) => write32(cpu, state + n * WORD_BYTES, word));
      write32(cpu, count, flavour.words);
      return 0;
    };
    return control.access(target, read, Kern.Terminated);
  });
  const setState = thread((target, a) => {
    const flavour = FLAVOURS[a(Arg.Flavour)],
      state = a(Arg.State);
    if (!flavour?.write || a(Arg.Count) < flavour.words) return Kern.InvalidArgument;
    // A thread inside a host call goes on where that call was made, whatever its registers say.
    if (!control.interruptible(target)) return Kern.NotSupported;
    const words = Uint32Array.from({ length: flavour.words }, (_, n) =>
      read32(cpu, state + n * WORD_BYTES),
    );
    return control.access(target, () => (flavour.write?.(cpu, words), 0), Kern.Terminated);
  });
  const abort = thread((target) => {
    control.interrupt(target);
    return 0;
  });
  return {
    _thread_suspend: thread((target) => control.suspend(target)),
    _thread_resume: thread((target) => (control.resume(target) ? 0 : Kern.Failure)),
    _thread_get_state: getState,
    _act_get_state: getState,
    _thread_set_state: setState,
    _act_set_state: setState,
    _thread_abort: abort,
    _thread_abort_safely: abort,
    _task_threads: taskThreads(services),
  };
}

/** Lists the task's threads in pages the caller gives back with vm_deallocate. */
function taskThreads({ cpu, control, mappings, retain }: MachThreadServices): SystemImport {
  return (a) => {
    if (a(List.Task) !== TASK_PORT) return Kern.SendInvalidDest;
    const threads = control.live(),
      bytes = Math.ceil((threads.length * WORD_BYTES) / PAGE_BYTES) * PAGE_BYTES,
      list = mappings.map(0, bytes);
    if (list === undefined) return Kern.ResourceShortage;
    threads.forEach(({ id }, n) =>
      write32(cpu, list + n * WORD_BYTES, retain(THREAD_PORT_BASE + id)),
    );
    write32(cpu, a(List.Threads), list);
    write32(cpu, a(List.Count), threads.length);
    return 0;
  };
}
