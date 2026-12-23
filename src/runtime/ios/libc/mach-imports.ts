import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { uptime } from "../threads/delayed-blocks";
import { PAGE_BYTES, PHYSICAL_MEMORY, type MappedMemory } from "./darwin-memory";
import type { GuestHeap } from "./guest-imports";
import type { SystemImport } from "./system/types";
import { machErrorText } from "./mach-errors";
import { HOST_PORT as HOST, Kern, TASK_PORT as TASK, THREAD_PORT_BASE } from "./mach/constants";
import { exceptionPortImports } from "./mach/exception-ports";
import { machMemoryImports, type Mappings } from "./mach/memory";
import { portImports } from "./mach/port-imports";
import { machThreadImports, type MachThreadServices } from "./mach/thread-imports";
import { threadInfoImports } from "./mach/thread-info";
import { threadPolicyImports } from "./mach/thread-policy";
import type { ProtectableMemory } from "./system/memory-protection";

const MACH_PORT_NULL = 0;
const MACH_PORT_DEAD = 0xffff_ffff;
const SEND_RIGHT = 0;
const Flavor = {
  HostBasic: 1,
  VmInfo: 2,
  CpuLoad: 3,
  VmInfo64: 4,
  TaskBasic: 4,
} as const;
const Count = { HostBasic: 12, VmInfo: 15, CpuLoad: 4, VmInfo64: 38, TaskBasic: 8 } as const;
const VmInfo = { Free: 0, Active: 1 } as const;
const VmInfo64 = { Free: 0, Active: 1 } as const;
const HostBasic = {
  MaxCpus: 0,
  AvailableCpus: 1,
  MemorySize: 2,
  CpuType: 3,
  CpuSubtype: 4,
  PhysicalCpus: 6,
  PhysicalCpusMax: 7,
  LogicalCpus: 8,
  LogicalCpusMax: 9,
  MaxMemory: 10,
} as const;
/** CPU_TYPE_ARM and CPU_SUBTYPE_ARM_V7S, the A6 of the emulated iPhone5,1. */
const CPU_TYPE_ARM = 12;
const CPU_SUBTYPE_ARM_V7S = 11;
const CpuState = { User: 0 } as const;
const TICKS_NS = 10_000_000n;
const WORD_BITS = 32n;
const LOW_WORD = 0xffff_ffffn;
const TaskInfo = { VirtualSize: 1, ResidentSize: 2, Policy: 7 } as const;
const Statistics = { Host: 0, Flavor: 1, Buffer: 2, Count: 3 } as const;
const Ports = { Task: 0, Name: 1, Right: 2, Delta: 3 } as const;

/** Fills a host or task information buffer, applying the kernel's argument checks. */
function reply(
  cpu: MappedMemory,
  a: GuestArguments,
  { flavor, count, host }: { flavor: number; count: number; host: number },
  fill: (words: Uint32Array) => void,
): number {
  if (a(Statistics.Host) !== host) return Kern.SendInvalidDest;
  if (a(Statistics.Flavor) !== flavor || !a(Statistics.Buffer) || !a(Statistics.Count))
    return Kern.InvalidArgument;
  if (read32(cpu, a(Statistics.Count)) < count) return Kern.Failure;
  const words = new Uint32Array(count);
  fill(words);
  cpu.write(a(Statistics.Buffer), new Uint8Array(words.buffer));
  write32(cpu, a(Statistics.Count), count);
  return 0;
}

function hostImports(cpu: MappedMemory): Record<string, SystemImport> {
  const pages = (): number => Math.ceil(cpu.mappedBytes / PAGE_BYTES);
  const free = (): number => Math.max(0, PHYSICAL_MEMORY / PAGE_BYTES - pages());
  const quad = (words: Uint32Array, index: number, value: bigint): void => {
    words[index] = Number(value & LOW_WORD);
    words[index + 1] = Number(value >> WORD_BITS);
  };
  const basic = (words: Uint32Array): void => {
    words[HostBasic.MaxCpus] = words[HostBasic.AvailableCpus] = 1;
    words[HostBasic.MemorySize] = PHYSICAL_MEMORY;
    words[HostBasic.CpuType] = CPU_TYPE_ARM;
    words[HostBasic.CpuSubtype] = CPU_SUBTYPE_ARM_V7S;
    words[HostBasic.PhysicalCpus] = words[HostBasic.PhysicalCpusMax] = 1;
    words[HostBasic.LogicalCpus] = words[HostBasic.LogicalCpusMax] = 1;
    quad(words, HostBasic.MaxMemory, BigInt(PHYSICAL_MEMORY));
  };
  const statistics =
    (flavor: number, count: number, fill: (w: Uint32Array) => void) => (a: GuestArguments) =>
      reply(cpu, a, { flavor, count, host: HOST }, fill);
  return {
    _host_info: (a) =>
      reply(cpu, a, { flavor: Flavor.HostBasic, count: Count.HostBasic, host: HOST }, basic),
    _host_statistics: (a) => {
      if (a(Statistics.Flavor) === Flavor.CpuLoad)
        return statistics(Flavor.CpuLoad, Count.CpuLoad, (words) => {
          words[CpuState.User] = Number(uptime() / TICKS_NS);
        })(a);
      return statistics(Flavor.VmInfo, Count.VmInfo, (words) => {
        words[VmInfo.Free] = free();
        words[VmInfo.Active] = pages();
      })(a);
    },
    _host_statistics64: statistics(Flavor.VmInfo64, Count.VmInfo64, (words) => {
      words[VmInfo64.Free] = free();
      words[VmInfo64.Active] = pages();
    }),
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
    ...hostImports(cpu),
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
    _host_page_size: (a) => {
      if (a(0) !== HOST || !a(1)) return Kern.InvalidArgument;
      write32(cpu, a(1), PAGE_BYTES);
      return 0;
    },
    _task_info: (a) =>
      reply(cpu, a, { flavor: Flavor.TaskBasic, count: Count.TaskBasic, host: TASK }, (words) => {
        words[TaskInfo.VirtualSize] = cpu.mappedBytes;
        words[TaskInfo.ResidentSize] = cpu.mappedBytes;
        words[TaskInfo.Policy] = 1;
      }),
  };
}
