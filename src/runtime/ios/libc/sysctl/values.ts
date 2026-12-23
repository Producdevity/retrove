import { GuestProcess, IOSPlatform } from "../../platform";
import { PAGE_BYTES, PHYSICAL_MEMORY } from "../darwin-memory";
import { AF_LINK, linkMessages } from "../network-links";
import { processInfo } from "./process-info";

const Top = { Kernel: 1, VirtualMemory: 2, Network: 4, Hardware: 6 } as const;
const KERN_PROC = 14;
const ProcessQuery = { All: 0, Process: 1 } as const;
const AF_ROUTE = 17;
const NET_RT_IFLIST = 3;
/** The kernel numbers names without a constant from here on, in the order it learns of them. */
const FIRST_NUMBERED = 100;
const CPU_COUNT = 1;
const CPU_TYPE_ARM = 12;
const CPU_SUBTYPE_ARM_V7S = 11;
/** CPUFAMILY_ARM_SWIFT, the A6 of the emulated iPhone5,1, and its caches. */
const CPU_FAMILY = 0x1e2d_6381;
const CACHE_LINE = 64;
const FIRST_LEVEL_CACHE = 0x8000;
const SECOND_LEVEL_CACHE = 0x10_0000;
const LITTLE_ENDIAN_ORDER = 1234;
/** mach_absolute_time counts nanoseconds here. */
const TIMEBASE_HZ = 1_000_000_000;
const POSIX_VERSION = 200112;
const BSD_REVISION = 199506;
const ARG_MAX = 262144;
const CLOCK_HZ = 100;
const CLOCK_TICK_US = 10_000;
const SWAP_USAGE_BYTES = 32;
const SWAP_PAGE_SIZE = 24;
const QUAD_BYTES = 8;
const MS_PER_SECOND = 1000;
const US_PER_MS = 1000;
const encoder = new TextEncoder();

export interface SysctlSource {
  readonly mappedBytes: () => number;
  readonly programName: string;
}
interface Variable {
  readonly name: string;
  readonly mib: readonly number[];
  readonly bytes: () => Uint8Array;
}

const text = (value: string) => (): Uint8Array => encoder.encode(value + "\0");
const words = (...values: number[]): Uint8Array =>
  new Uint8Array(Uint32Array.from(values, (value) => value >>> 0).buffer);
const word =
  (value: number): (() => Uint8Array) =>
  () =>
    words(value);
function quad(value: number): Uint8Array {
  const bytes = new Uint8Array(QUAD_BYTES);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true);
  return bytes;
}
const bootTime = (): number => Date.now() - performance.now();
function bootTimeval(): Uint8Array {
  const ms = bootTime();
  return words(Math.floor(ms / MS_PER_SECOND), Math.floor((ms % MS_PER_SECOND) * US_PER_MS));
}
/** struct xsw_usage: iOS never swaps. */
function swapUsage(): Uint8Array {
  const bytes = new Uint8Array(SWAP_USAGE_BYTES);
  new DataView(bytes.buffer).setUint32(SWAP_PAGE_SIZE, PAGE_BYTES, true);
  return bytes;
}

/** The numbers <sys/sysctl.h> has constants for. */
const NUMBERS: Readonly<Record<string, number>> = {
  "kern.ostype": 1,
  "kern.osrelease": 2,
  "kern.osrevision": 3,
  "kern.version": 4,
  "kern.argmax": 8,
  "kern.hostname": 10,
  "kern.clockrate": 12,
  "kern.posix1version": 17,
  "kern.boottime": 21,
  "kern.osversion": 65,
  "vm.swapusage": 5,
  "hw.machine": 1,
  "hw.model": 2,
  "hw.ncpu": 3,
  "hw.byteorder": 4,
  "hw.physmem": 5,
  "hw.usermem": 6,
  "hw.pagesize": 7,
  "hw.cachelinesize": 16,
  "hw.l1icachesize": 17,
  "hw.l1dcachesize": 18,
  "hw.l2cachesize": 20,
  "hw.tbfrequency": 23,
  "hw.memsize": 24,
  "hw.availcpu": 25,
};
const TOP_LEVEL: Readonly<Record<string, number>> = {
  kern: Top.Kernel,
  vm: Top.VirtualMemory,
  hw: Top.Hardware,
};

function variables({ mappedBytes }: SysctlSource): Variable[] {
  const entries: [string, () => Uint8Array][] = [
    ["kern.ostype", text(IOSPlatform.KernelName)],
    ["kern.osrelease", text(IOSPlatform.KernelRelease)],
    ["kern.osrevision", word(BSD_REVISION)],
    ["kern.version", text(IOSPlatform.KernelVersion)],
    ["kern.argmax", word(ARG_MAX)],
    ["kern.hostname", text(IOSPlatform.NodeName)],
    ["kern.clockrate", () => words(CLOCK_HZ, CLOCK_TICK_US, 0, CLOCK_HZ, CLOCK_HZ)],
    ["kern.posix1version", word(POSIX_VERSION)],
    ["kern.boottime", bootTimeval],
    ["kern.osversion", text(IOSPlatform.Build)],
    ["vm.swapusage", swapUsage],
    ["hw.machine", text(IOSPlatform.Model)],
    ["hw.model", text(IOSPlatform.Board)],
    ["hw.ncpu", word(CPU_COUNT)],
    ["hw.byteorder", word(LITTLE_ENDIAN_ORDER)],
    ["hw.physmem", word(PHYSICAL_MEMORY)],
    ["hw.usermem", () => words(Math.max(0, PHYSICAL_MEMORY - mappedBytes()))],
    ["hw.pagesize", word(PAGE_BYTES)],
    ["hw.cachelinesize", word(CACHE_LINE)],
    ["hw.l1icachesize", word(FIRST_LEVEL_CACHE)],
    ["hw.l1dcachesize", word(FIRST_LEVEL_CACHE)],
    ["hw.l2cachesize", word(SECOND_LEVEL_CACHE)],
    ["hw.tbfrequency", word(TIMEBASE_HZ)],
    ["hw.memsize", () => quad(PHYSICAL_MEMORY)],
    ["hw.availcpu", word(CPU_COUNT)],
    ["hw.activecpu", word(CPU_COUNT)],
    ["hw.physicalcpu", word(CPU_COUNT)],
    ["hw.physicalcpu_max", word(CPU_COUNT)],
    ["hw.logicalcpu", word(CPU_COUNT)],
    ["hw.logicalcpu_max", word(CPU_COUNT)],
    ["hw.cputype", word(CPU_TYPE_ARM)],
    ["hw.cpusubtype", word(CPU_SUBTYPE_ARM_V7S)],
    ["hw.cpufamily", word(CPU_FAMILY)],
    ["hw.cpu64bit_capable", word(0)],
    ["hw.optional.floatingpoint", word(1)],
    ["hw.optional.neon", word(1)],
  ];
  return entries.map(([name, bytes], index) => {
    const top = TOP_LEVEL[name.split(".")[0] ?? ""] ?? 0;
    return { name, mib: [top, NUMBERS[name] ?? FIRST_NUMBERED + index], bytes };
  });
}

/** The kernel state iOS shows an app: by name, or by the numbers of <sys/sysctl.h>. */
export class SysctlValues {
  readonly #variables: readonly Variable[];
  constructor(private readonly source: SysctlSource) {
    this.#variables = variables(source);
  }
  mib(name: string): readonly number[] | undefined {
    if (name === "kern.proc") return [Top.Kernel, KERN_PROC];
    return this.#variables.find((variable) => variable.name === name)?.mib;
  }
  read(mib: readonly number[]): Uint8Array | undefined {
    const [top, second, third, ...rest] = mib;
    if (top === Top.Kernel && second === KERN_PROC) return this.#processes(third, rest[0]);
    if (top === Top.Network) return interfaces(mib);
    if (third !== undefined) return undefined;
    return this.#variables.find(({ mib }) => mib[0] === top && mib[1] === second)?.bytes();
  }
  #processes(query: number | undefined, id: number | undefined): Uint8Array | undefined {
    const own = (): Uint8Array =>
      processInfo(this.source.programName, Math.floor(bootTime() / MS_PER_SECOND));
    if (query === ProcessQuery.All) return own();
    if (query !== ProcessQuery.Process || id === undefined) return undefined;
    return id === GuestProcess.Identifier ? own() : new Uint8Array();
  }
}

/** The interface list, which apps read hardware addresses from. */
function interfaces(mib: readonly number[]): Uint8Array | undefined {
  const [, domain, protocol, family, operation, index = 0] = mib;
  if (domain !== AF_ROUTE || protocol || operation !== NET_RT_IFLIST) return undefined;
  return !family || family === AF_LINK ? linkMessages(index) : undefined;
}
