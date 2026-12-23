import type { ErrnoAddress } from "./bsd-errno";
import type { GuestMemory, Heap } from "../../memory/guest-memory";
import { ctypeImports } from "./ctype-imports";
import { dlImports, type SymbolResolver } from "./dl-imports";
import type { GuestImport } from "./guest-imports";
import { libraryVersionImports } from "./library-versions";
import { pathNameImports } from "./path-names";
import { rand48Imports } from "./rand48";
import { stdlibImports } from "./stdlib-imports";
import {
  bitScanImports,
  byteExtraImports,
  stringExtraImports,
  tokenImports,
} from "./string-extras";
import type { Finalizer } from "./system/types";

/** Portable C library functions that need no file or thread state. */
export function commonLibcImports(
  cpu: GuestMemory,
  heap: Heap,
  errno: ErrnoAddress,
  finalizers: Finalizer[],
  symbols: SymbolResolver,
): Record<string, GuestImport> {
  return {
    ...stdlibImports(cpu, finalizers),
    ...rand48Imports(cpu, heap),
    ...ctypeImports(),
    ...stringExtraImports(cpu, heap),
    ...byteExtraImports(cpu),
    ...tokenImports(cpu),
    ...bitScanImports(),
    ...pathNameImports(cpu, heap, errno),
    ...dlImports(cpu, heap, symbols),
    ...libraryVersionImports(cpu),
  };
}
