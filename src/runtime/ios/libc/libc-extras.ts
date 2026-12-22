import type { GuestMemory, Heap } from "../../memory/guest-memory";
import { fnmatchImports } from "./fnmatch";
import { getoptImports } from "./getopt-imports";
import type { GuestImport } from "./guest-imports";
import { multibyteImports } from "./multibyte";
import { iconvImports } from "./iconv-imports";
import { regexImports } from "./regex-imports";
import { timeExtraImports } from "./time-extras";
import { wideClassImports } from "./wide-classes";
import { wideStringImports } from "./wide-strings";
import { textImports } from "./string-text-imports";

export interface ExtraServices {
  readonly data: ReadonlyMap<string, number>;
  readonly programName: () => string;
  readonly writeBytes: (fd: number, bytes: Uint8Array) => Promise<number>;
}

/** Text, conversion and command-line imports that need no file system. */
export function extraLibcImports(
  cpu: GuestMemory,
  heap: Heap,
  errno: number,
  services: ExtraServices,
): Record<string, GuestImport> {
  return {
    ...textImports(cpu, heap),
    ...multibyteImports(cpu, errno),
    ...wideStringImports(cpu, heap),
    ...wideClassImports(cpu, errno),
    ...fnmatchImports(cpu),
    ...timeExtraImports(cpu, heap, services.data),
    ...regexImports(cpu),
    ...iconvImports(cpu, heap, errno),
    ...getoptImports(cpu, services.data, services.programName, services.writeBytes),
  };
}
