import { move, type GuestMemory, type Heap } from "../../../memory/guest-memory";
import { PAGE_BYTES, PHYSICAL_MEMORY } from "../darwin-memory";
import type { SystemImport } from "./types";

const LOG_PAGE_BYTES = Math.log2(PAGE_BYTES);
const Arg = { Zone: 0, Pointer: 1, Count: 1, Size: 2 } as const;

/**
 * NSZone is malloc_zone_t on iOS, so the Foundation zone and page functions route through the
 * malloc zone imports; a null zone means the default zone.
 */
export function foundationMemoryImports(
  cpu: GuestMemory,
  heap: Heap,
  zones: Record<string, SystemImport>,
): Record<string, SystemImport> {
  const zone = (name: string): SystemImport => {
    const target = zones[name];
    if (!target) throw new Error(`Missing malloc zone import ${name}`);
    return target;
  };
  const defaultZone = zone("_malloc_default_zone"),
    zoneMalloc = zone("_malloc_zone_malloc"),
    zoneCalloc = zone("_malloc_zone_calloc"),
    zoneRealloc = zone("_malloc_zone_realloc"),
    zoneFree = zone("_malloc_zone_free");
  const orDefault = (a: (index: number) => number) => (index: number) =>
    index === Arg.Zone && !a(Arg.Zone) ? Number(defaultZone(a)) : a(index);
  const roundDown = (bytes: number) => bytes - (bytes % PAGE_BYTES);
  return {
    _NSDefaultMallocZone: (a) => defaultZone(a),
    _NSCreateZone: (a) => zone("_malloc_create_zone")(a),
    _NSRecycleZone: (a) => zone("_malloc_destroy_zone")(a),
    _NSZoneMalloc: (a) => zoneMalloc(orDefault(a)),
    _NSZoneCalloc: (a) => zoneCalloc(orDefault(a)),
    _NSZoneRealloc: (a) => zoneRealloc(orDefault(a)),
    _NSZoneFree: (a) => zoneFree(orDefault(a)),
    _NSZoneFromPointer: (a) => zone("_malloc_zone_from_ptr")(a),
    _NSPageSize: () => PAGE_BYTES,
    _NSLogPageSize: () => LOG_PAGE_BYTES,
    _NSRoundDownToMultipleOfPageSize: (a) => roundDown(a(0)),
    _NSRoundUpToMultipleOfPageSize: (a) => roundDown(a(0) + PAGE_BYTES - 1),
    _NSRealMemoryAvailable: () => PHYSICAL_MEMORY,
    _NSAllocateMemoryPages: (a) => {
      const bytes = roundDown(a(0) + PAGE_BYTES - 1),
        pointer = heap.alloc(bytes, PAGE_BYTES);
      if (pointer) cpu.write(pointer, new Uint8Array(bytes));
      return pointer;
    },
    _NSDeallocateMemoryPages: (a) => {
      if (heap.live.has(a(0))) heap.free(a(0));
    },
    _NSCopyMemoryPages: (a) => move(cpu, a(Arg.Pointer), a(0), a(Arg.Size)),
  };
}
