import { fill, HEAP_ALIGNMENT, type GuestMemory } from "../../memory/guest-memory";
import type { LocalHeap } from "./heap-cache";
import { Forward, type LocalImport } from "./local-import-types";

export const HEAP_NAMES: readonly string[] = [
  "_malloc",
  "_calloc",
  "_free",
  "__Znwj",
  "__Znaj",
  "__ZdlPv",
  "__ZdaPv",
];
const Argument = { Count: 0, Size: 1 } as const;

/**
 * malloc and free from the thread's heap cache: small blocks the main thread reserved, and frees
 * queued for the main thread to apply. Anything the cache cannot answer runs on the main thread.
 */
export function heapImports(memory: GuestMemory, heap: LocalHeap): Record<string, LocalImport> {
  const allocate: LocalImport = (a) => heap.take(a(0)) || Forward;
  const release: LocalImport = (a) => {
    const address = a(0);
    if (address % HEAP_ALIGNMENT) return Forward;
    if (!address || heap.give(address)) return undefined;
    return Forward;
  };
  return {
    _malloc: allocate,
    __Znwj: allocate,
    __Znaj: allocate,
    _free: release,
    __ZdlPv: release,
    __ZdaPv: release,
    _calloc: (a) => {
      const bytes = a(Argument.Count) * a(Argument.Size),
        address = heap.take(bytes);
      if (!address) return Forward;
      if (bytes) fill(memory, address, 0, bytes);
      return address;
    },
  };
}
