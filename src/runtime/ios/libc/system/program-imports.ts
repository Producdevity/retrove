import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestHeap } from "../guest-imports";
import type { Environment } from "./environment";
import type { SystemImport } from "./types";

const ARGUMENT_COUNT = 1;
const encoder = new TextEncoder();

/** The program's path, arguments and environment as crt_externs.h and dyld expose them. */
export function programImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  environment: Environment,
  executablePath: string,
): Record<string, SystemImport> {
  /** Allocates a word that holds `value` the first time a guest asks for its address. */
  const cell = (value: () => number): (() => number) => {
    let pointer = 0;
    return () => {
      if (!pointer) {
        pointer = heap.zero(WORD_BYTES);
        write32(cpu, pointer, value());
      }
      return pointer;
    };
  };
  const argumentList = (): number => {
    const list = heap.zero((ARGUMENT_COUNT + 1) * WORD_BYTES);
    write32(cpu, list, heap.string(executablePath));
    return list;
  };
  return {
    __NSGetExecutablePath: (a) => {
      const bytes = encoder.encode(`${executablePath}\0`);
      if (read32(cpu, a(1)) < bytes.length) {
        write32(cpu, a(1), bytes.length);
        return -1;
      }
      cpu.write(a(0), bytes);
      return 0;
    },
    __NSGetArgc: cell(() => ARGUMENT_COUNT),
    __NSGetArgv: cell(argumentList),
    __NSGetProgname: cell(() => heap.string(executablePath.split("/").pop() ?? "")),
    __NSGetEnviron: () => environment.block(cpu),
  };
}
