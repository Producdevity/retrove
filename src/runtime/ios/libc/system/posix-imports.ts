import type { Heap } from "../../../memory/guest-memory";
import { besselImports } from "../bessel-imports";
import { complexImports } from "../complex-imports";
import { listImports } from "../list-imports";
import { numberTextImports } from "../number-text";
import { machImports } from "../mach-imports";
import { sortImports } from "../sort-imports";
import { treeImports } from "../tree-imports";
import { accountImports } from "./account-imports";
import { identityImports } from "./identity-imports";
import { mallocImports } from "./malloc-zones";
import { memoryProtectionImports, type ProtectableMemory } from "./memory-protection";
import { signalImports } from "./signal-imports";
import { spawnImports } from "./spawn-imports";
import type { CallGuest, SystemCpu, SystemImport } from "./types";

export interface PosixServices {
  readonly cpu: SystemCpu & ProtectableMemory;
  readonly heap: Heap;
  readonly errno: number;
  readonly callGuest: CallGuest;
  readonly threadID: () => number;
  readonly threadExists: (id: number) => boolean;
  readonly descriptorExists: (fd: number) => boolean;
  readonly programName: string;
}

/** Process, signal, memory-zone, Mach, math and search calls that need no outside services. */
export function posixImports(services: PosixServices): Record<string, SystemImport> {
  const { cpu, heap, errno, callGuest } = services;
  return {
    ...signalImports({ ...services, cpu }),
    ...identityImports({
      cpu,
      heap,
      errno,
      exists: services.descriptorExists,
      programName: services.programName,
      residentBytes: () => cpu.mappedBytes,
    }),
    ...accountImports(cpu, heap, errno),
    ...numberTextImports(cpu, heap),
    ...spawnImports(cpu, errno),
    ...memoryProtectionImports(cpu, errno),
    ...mallocImports(cpu, heap),
    ...machImports(cpu, heap, services.threadID),
    ...besselImports(),
    ...complexImports(),
    ...sortImports(cpu, errno, callGuest),
    ...treeImports(cpu, heap, callGuest),
    ...listImports(cpu, heap, errno),
  };
}
