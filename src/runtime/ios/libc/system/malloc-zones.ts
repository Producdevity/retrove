import { readString, write32, type GuestMemory, type Heap } from "../../../memory/guest-memory";
import { PAGE_BYTES } from "../darwin-memory";
import { foundationMemoryImports } from "./foundation-memory";
import { resize } from "./memory-imports";
import type { SystemImport } from "./types";

const GRANULE = 16;
const WORD_BYTES = 4;
/** malloc_zone_t from the 32-bit Darwin headers: 16 words, zeroed apart from the name and version. */
const ZONE_BYTES = 64;
const ZoneField = { Name: 36, Version: 48 } as const;
const ZONE_VERSION = 8;
const DEFAULT_ZONE = "DefaultMallocZone";
const PURGEABLE_ZONE = "DefaultPurgeableMallocZone";
const Arg = { Zone: 0, Size: 1, Count: 1, Third: 2 } as const;

interface Zone {
  readonly pointer: number;
  readonly owned: Set<number>;
}

export const goodSize = (size: number): number => Math.ceil(Math.max(1, size) / GRANULE) * GRANULE;

/** malloc zones all draw on the one guest heap; a zone only remembers what it handed out. */
export function mallocImports(cpu: GuestMemory, heap: Heap): Record<string, SystemImport> {
  const zones = zoneImports(cpu, heap);
  return {
    ...zones,
    ...foundationMemoryImports(cpu, heap, zones),
    _malloc_good_size: (a) => goodSize(a(0)),
    _malloc_make_purgeable: () => 0,
    _malloc_make_nonpurgeable: () => 0,
    _malloc_zone_pressure_relief: () => 0,
    _valloc: (a) => heap.alloc(a(0), PAGE_BYTES),
    _reallocf: (a) => {
      const pointer = resize(cpu, heap, a(0), a(1));
      if (!pointer && a(0) && heap.live.has(a(0))) heap.free(a(0));
      return pointer;
    },
  };
}

/** malloc_zone_statistics and mstats; the zones share what the one heap has reserved. */
function statisticsImports(
  cpu: GuestMemory,
  heap: Heap,
  zoneOf: (block: number) => number,
): Record<string, SystemImport> {
  /** The number and bytes of the live blocks of one zone, or of all with zone 0. */
  const usage = (zone: number): readonly [number, number] => {
    let blocks = 0,
      bytes = 0;
    for (const [pointer, size] of heap.live) {
      if (zone && zoneOf(pointer) !== zone) continue;
      blocks++;
      bytes += size;
    }
    return [blocks, bytes];
  };
  const store = (at: number, words: readonly number[]): void => {
    words.forEach((word, n) => write32(cpu, at + n * WORD_BYTES, word));
  };
  return {
    _malloc_zone_statistics: (a) => {
      const reserved = heap.reservedBytes;
      store(a(1), [...usage(a(Arg.Zone)), reserved, reserved]);
    },
    /** Returns its struct through the pointer in r0; free space counts as one chunk. */
    _mstats: (a) => {
      const [blocks, bytes] = usage(0),
        reserved = heap.reservedBytes;
      store(a(0), [reserved, blocks, bytes, 1, reserved - bytes]);
    },
  };
}

function zoneImports(cpu: GuestMemory, heap: Heap): Record<string, SystemImport> {
  const zones = new Map<number, Zone>();
  const owners = new Map<number, Zone>();
  const names = new Map<number, number>();
  const create = (name: string | undefined): Zone => {
    const pointer = heap.zero(ZONE_BYTES);
    if (!pointer) throw new Error("Guest heap exhausted creating a malloc zone");
    const zone = { pointer, owned: new Set<number>() };
    write32(cpu, pointer + ZoneField.Version, ZONE_VERSION);
    zones.set(pointer, zone);
    if (name !== undefined) rename(zone, name);
    return zone;
  };
  const rename = (zone: Zone, name: string | undefined): void => {
    const previous = names.get(zone.pointer);
    if (previous) heap.free(previous);
    const copy = name === undefined ? 0 : heap.string(name);
    names.set(zone.pointer, copy);
    write32(cpu, zone.pointer + ZoneField.Name, copy);
  };
  const defaultZone = create(DEFAULT_ZONE),
    purgeable = create(PURGEABLE_ZONE);
  const zoneOf = (pointer: number): Zone => zones.get(pointer) ?? defaultZone;
  const adopt = (zone: Zone, pointer: number): number => {
    if (pointer) {
      owners.set(pointer, zone);
      zone.owned.add(pointer);
    }
    return pointer;
  };
  const forget = (pointer: number): void => {
    owners.get(pointer)?.owned.delete(pointer);
    owners.delete(pointer);
  };
  const release = (pointer: number): void => {
    forget(pointer);
    if (heap.live.has(pointer)) heap.free(pointer);
  };
  const aligned = (zone: Zone, alignment: number, size: number): number =>
    alignment < WORD_BYTES || alignment & (alignment - 1)
      ? 0
      : adopt(zone, heap.alloc(size, Math.max(GRANULE, alignment)));
  return {
    ...statisticsImports(cpu, heap, (block) => (owners.get(block) ?? defaultZone).pointer),
    _malloc_default_zone: () => defaultZone.pointer,
    _malloc_default_purgeable_zone: () => purgeable.pointer,
    _malloc_zone_malloc: (a) => adopt(zoneOf(a(Arg.Zone)), heap.alloc(a(Arg.Size))),
    _malloc_zone_calloc: (a) => adopt(zoneOf(a(Arg.Zone)), heap.zero(a(Arg.Count) * a(Arg.Third))),
    _malloc_zone_valloc: (a) => aligned(zoneOf(a(Arg.Zone)), PAGE_BYTES, a(Arg.Size)),
    _malloc_zone_memalign: (a) => aligned(zoneOf(a(Arg.Zone)), a(Arg.Size), a(Arg.Third)),
    _malloc_zone_free: (a) => release(a(Arg.Size)),
    _malloc_zone_realloc: (a) => {
      const zone = zoneOf(a(Arg.Zone)),
        old = a(Arg.Size),
        pointer = resize(cpu, heap, old, a(Arg.Third));
      if (pointer && pointer !== old) forget(old);
      return adopt(zone, pointer);
    },
    _malloc_zone_from_ptr: (a) =>
      owners.get(a(0))?.pointer ?? (heap.live.has(a(0)) ? defaultZone.pointer : 0),
    _malloc_create_zone: () => create(undefined).pointer,
    _malloc_set_zone_name: (a) => {
      const zone = zones.get(a(0));
      if (zone) rename(zone, a(1) ? readString(cpu, a(1)) : undefined);
    },
    _malloc_get_zone_name: (a) => (zones.has(a(0)) ? (names.get(a(0)) ?? 0) : 0),
    _malloc_destroy_zone: (a) => {
      const zone = zones.get(a(0));
      if (!zone || zone === defaultZone || zone === purgeable) return;
      for (const pointer of [...zone.owned]) release(pointer);
      rename(zone, undefined);
      zones.delete(zone.pointer);
      names.delete(zone.pointer);
      heap.free(zone.pointer);
    },
  };
}
