import { read32 } from "../../../memory/guest-memory";
import { uptime } from "../../threads/delayed-blocks";
import type { MappedMemory } from "../darwin-memory";
import type { SystemImport } from "../system/types";
import { TASK_PORT } from "./constants";
import { reply, setWide, type InfoFlavour } from "./information";

const POLICY_TIMESHARE = 1;
const OLD_WIDE_FLAVOUR = 5;
const COUNT_ARGUMENT = 3;
const NS_PER_SECOND = 1_000_000_000n;
const NS_PER_US = 1000n;
const Absolute = { TotalUser: 0, ThreadsUser: 4 } as const;
const Basic = { VirtualSize: 1, ResidentSize: 2, Policy: 7 } as const;
const Basic64 = { VirtualSize: 1, ResidentSize: 3, Policy: 9 } as const;
const MachBasic = { VirtualSize: 0, ResidentSize: 2, MaxResident: 4, Policy: 10 } as const;

/** task_info for the one task. The times of the basic flavours are those of ended threads. */
export function taskInfoImports(cpu: MappedMemory): Record<string, SystemImport> {
  const small: InfoFlavour = {
    count: 8,
    fill: (words) => {
      words[Basic.VirtualSize] = words[Basic.ResidentSize] = cpu.mappedBytes;
      words[Basic.Policy] = POLICY_TIMESHARE;
    },
  };
  const wide: InfoFlavour = {
    count: 10,
    fill: (words) => {
      words[Basic64.VirtualSize] = words[Basic64.ResidentSize] = cpu.mappedBytes;
      words[Basic64.Policy] = POLICY_TIMESHARE;
    },
  };
  const flavours: Readonly<Record<number, InfoFlavour>> = {
    // TASK_ABSOLUTETIME_INFO: processor time passes with real time, as for getrusage.
    1: {
      count: 8,
      fill: (words) => {
        setWide(words, Absolute.TotalUser, uptime());
        setWide(words, Absolute.ThreadsUser, uptime());
      },
    },
    // TASK_THREAD_TIMES_INFO
    3: {
      count: 4,
      fill: (words) => {
        const now = uptime();
        words[0] = Number(now / NS_PER_SECOND);
        words[1] = Number((now % NS_PER_SECOND) / NS_PER_US);
      },
    },
    // TASK_BASIC_INFO_32 and TASK_BASIC2_INFO_32
    4: small,
    6: small,
    // TASK_BASIC_INFO_64, by its number before and since iOS 5
    5: wide,
    18: wide,
    // MACH_TASK_BASIC_INFO
    20: {
      count: 12,
      fill: (words) => {
        words[MachBasic.VirtualSize] = words[MachBasic.ResidentSize] = cpu.mappedBytes;
        words[MachBasic.MaxResident] = cpu.mappedBytes;
        words[MachBasic.Policy] = POLICY_TIMESHARE;
      },
    },
  };
  /** Before iOS 5 the 64-bit flavour had 32-bit sizes on ARM, which its caller's count tells. */
  const old = { [OLD_WIDE_FLAVOUR]: small };
  return {
    _task_info: (a) => {
      const count = a(COUNT_ARGUMENT),
        narrow = a(1) === OLD_WIDE_FLAVOUR && count && read32(cpu, count) < wide.count;
      return reply(cpu, a, TASK_PORT, narrow ? old : flavours);
    },
  };
}
