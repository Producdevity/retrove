import { write32 } from "../../../memory/guest-memory";
import { IOSPlatform } from "../../platform";
import { uptime } from "../../threads/delayed-blocks";
import { PAGE_BYTES, PHYSICAL_MEMORY, type MappedMemory } from "../darwin-memory";
import type { SystemImport } from "../system/types";
import { HOST_PORT, Kern } from "./constants";
import { reply, setWide, type InfoFlavour } from "./information";
import type { Mappings } from "./memory";

const VmInfo = { Free: 0, Active: 1 } as const;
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
const ProcessorBasic = { Type: 0, Subtype: 1, Running: 2, Slot: 3, Master: 4 } as const;
const CPU_STATE_USER = 0;
const TICKS_NS = 10_000_000n;
const Processor = { Flavour: 1, Processors: 2, List: 3, Count: 4 } as const;

const load = (words: Uint32Array): void => {
  words[CPU_STATE_USER] = Number(uptime() / TICKS_NS);
};
const hostBasic = (words: Uint32Array): void => {
  words[HostBasic.MaxCpus] = words[HostBasic.AvailableCpus] = 1;
  words[HostBasic.MemorySize] = PHYSICAL_MEMORY;
  words[HostBasic.CpuType] = CPU_TYPE_ARM;
  words[HostBasic.CpuSubtype] = CPU_SUBTYPE_ARM_V7S;
  words[HostBasic.PhysicalCpus] = words[HostBasic.PhysicalCpusMax] = 1;
  words[HostBasic.LogicalCpus] = words[HostBasic.LogicalCpusMax] = 1;
  setWide(words, HostBasic.MaxMemory, BigInt(PHYSICAL_MEMORY));
};
const processorBasic = (words: Uint32Array): void => {
  words[ProcessorBasic.Type] = CPU_TYPE_ARM;
  words[ProcessorBasic.Subtype] = CPU_SUBTYPE_ARM_V7S;
  words[ProcessorBasic.Running] = words[ProcessorBasic.Master] = 1;
};
/** PROCESSOR_BASIC_INFO and PROCESSOR_CPU_LOAD_INFO, for the one processor. */
const PROCESSOR_FLAVOURS: Readonly<Record<number, InfoFlavour>> = {
  1: { count: 5, fill: processorBasic },
  2: { count: 4, fill: load },
};

/** What the host port tells of the emulated device. */
export function hostImports(cpu: MappedMemory, mappings: Mappings): Record<string, SystemImport> {
  const memory = (words: Uint32Array): void => {
    const pages = Math.ceil(cpu.mappedBytes / PAGE_BYTES);
    words[VmInfo.Free] = Math.max(0, PHYSICAL_MEMORY / PAGE_BYTES - pages);
    words[VmInfo.Active] = pages;
  };
  const kernel = new TextEncoder().encode(`${IOSPlatform.KernelVersion}\0`);
  return {
    // HOST_BASIC_INFO
    _host_info: (a) => reply(cpu, a, HOST_PORT, { 1: { count: 12, fill: hostBasic } }),
    // HOST_VM_INFO and HOST_CPU_LOAD_INFO
    _host_statistics: (a) =>
      reply(cpu, a, HOST_PORT, { 2: { count: 15, fill: memory }, 3: { count: 4, fill: load } }),
    // HOST_VM_INFO64
    _host_statistics64: (a) => reply(cpu, a, HOST_PORT, { 4: { count: 38, fill: memory } }),
    _host_page_size: (a) => {
      if (a(0) !== HOST_PORT || !a(1)) return Kern.InvalidArgument;
      write32(cpu, a(1), PAGE_BYTES);
      return 0;
    },
    _host_kernel_version: (a) => {
      if (a(0) !== HOST_PORT) return Kern.InvalidArgument;
      cpu.write(a(1), kernel);
      return 0;
    },
    /** Lists the processors in pages the caller gives back with vm_deallocate. */
    _host_processor_info: (a) => {
      const flavour = PROCESSOR_FLAVOURS[a(Processor.Flavour)];
      if (a(0) !== HOST_PORT || !flavour) return Kern.InvalidArgument;
      const list = mappings.map(0, PAGE_BYTES);
      if (list === undefined) return Kern.ResourceShortage;
      const words = new Uint32Array(flavour.count);
      flavour.fill(words);
      cpu.write(list, new Uint8Array(words.buffer));
      write32(cpu, a(Processor.Processors), 1);
      write32(cpu, a(Processor.List), list);
      write32(cpu, a(Processor.Count), flavour.count);
      return 0;
    },
  };
}
