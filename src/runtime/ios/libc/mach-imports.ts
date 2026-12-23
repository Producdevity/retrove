import { write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { GuestProcess } from "../platform";
import type { MappedMemory } from "./darwin-memory";
import type { GuestHeap } from "./guest-imports";
import type { SystemImport } from "./system/types";
import { machErrorText } from "./mach-errors";
import { clockImports } from "./mach/clocks";
import { HOST_PORT as HOST, Kern, TASK_PORT as TASK, THREAD_PORT_BASE } from "./mach/constants";
import { exceptionPortImports } from "./mach/exception-ports";
import { hostImports } from "./mach/host-info";
import { machMemoryImports, type Mappings } from "./mach/memory";
import { portImports } from "./mach/port-imports";
import { taskInfoImports } from "./mach/task-info";
import { machThreadImports, type MachThreadServices } from "./mach/thread-imports";
import { threadInfoImports } from "./mach/thread-info";
import { threadPolicyImports } from "./mach/thread-policy";
import type { ProtectableMemory } from "./system/memory-protection";

const MACH_PORT_NULL = 0;
const MACH_PORT_DEAD = 0xffff_ffff;
const SEND_RIGHT = 0;
const Ports = { Task: 0, Name: 1, Right: 2, Delta: 3 } as const;

/** The task's own process, the only one it may ask about. */
function processImports(cpu: MappedMemory): Record<string, SystemImport> {
  return {
    _task_for_pid: (a) => {
      if (a(0) !== TASK) return Kern.SendInvalidDest;
      const own = a(1) === GuestProcess.Identifier;
      write32(cpu, a(Ports.Right), own ? TASK : MACH_PORT_NULL);
      return own ? 0 : Kern.Failure;
    },
    _pid_for_task: (a) => {
      if (!a(1) || a(0) !== TASK) return Kern.Failure;
      write32(cpu, a(1), GuestProcess.Identifier);
      return 0;
    },
  };
}

export type MachThreads = Pick<MachThreadServices, "cpu" | "control">;
export interface MachServices {
  readonly cpu: MappedMemory & ProtectableMemory;
  readonly heap: GuestHeap;
  readonly threadID: () => number;
  readonly threadExists: (id: number) => boolean;
  readonly mappings: Mappings;
  /** Without it, the calls that act on threads stay missing. */
  readonly machThreads?: MachThreads | undefined;
}

/** Mach host, task and port calls over the one emulated host, task and thread. */
export function machImports({
  cpu,
  heap,
  threadID,
  threadExists,
  mappings,
  machThreads,
}: MachServices): Record<string, SystemImport> {
  const { ports, imports } = portImports(cpu);
  /** Threads go by their mach_thread_self port or by the pthread_mach_thread_np name. */
  const threadOf = (port: number): number | undefined => {
    const id = port > THREAD_PORT_BASE ? port - THREAD_PORT_BASE : port;
    return threadExists(id) ? id : undefined;
  };
  const references = new Map<number, number>([
    [HOST, 1],
    [TASK, 1],
  ]);
  const messages = new Map<number, number>();
  const retain = (name: number): number => {
    references.set(name, (references.get(name) ?? 0) + 1);
    return name;
  };
  const known = (a: GuestArguments): number => {
    if (a(Ports.Task) !== TASK) return Kern.SendInvalidDest;
    const known = references.has(a(Ports.Name)) || threadOf(a(Ports.Name)) !== undefined;
    return known ? 0 : Kern.InvalidName;
  };
  return {
    ...hostImports(cpu, mappings),
    ...taskInfoImports(cpu),
    ...processImports(cpu),
    ...clockImports(cpu, retain),
    ...imports,
    ...exceptionPortImports(cpu, ports, threadOf),
    ...threadInfoImports(cpu, threadOf, (id) => machThreads?.control.suspensions(id) ?? 0),
    ...threadPolicyImports(cpu, threadOf),
    ...(machThreads && machThreadImports({ ...machThreads, mappings, threadOf, retain })),
    ...machMemoryImports(cpu, mappings),
    _mach_host_self: () => retain(HOST),
    _mach_thread_self: () => retain(THREAD_PORT_BASE + threadID()),
    _mach_port_deallocate: (a) => {
      const name = a(Ports.Name);
      if (name === MACH_PORT_NULL || name === MACH_PORT_DEAD) return 0;
      if (a(Ports.Task) === TASK && ports.get(name)) return ports.deallocate(name);
      const status = known(a);
      if (!status) references.set(name, Math.max(1, (references.get(name) ?? 1) - 1));
      return status;
    },
    _mach_port_mod_refs: (a) => {
      if (a(Ports.Task) === TASK && ports.get(a(Ports.Name)))
        return ports.modify(a(Ports.Name), a(Ports.Right), a(Ports.Delta) | 0);
      const status = known(a);
      if (status) return status;
      if (a(Ports.Right) !== SEND_RIGHT) return Kern.InvalidRight;
      const next = (references.get(a(Ports.Name)) ?? 0) + (a(Ports.Delta) | 0);
      if (next < 0) return Kern.InvalidValue;
      references.set(a(Ports.Name), next);
      return 0;
    },
    _mach_error_string: (a) => {
      const text = machErrorText(a(0) | 0);
      let pointer = messages.get(a(0) | 0);
      if (pointer === undefined) messages.set(a(0) | 0, (pointer = heap.string(text)));
      return pointer;
    },
  };
}
