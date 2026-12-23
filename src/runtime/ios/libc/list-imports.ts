import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import type { GuestHeap } from "./guest-imports";
import type { SystemImport } from "./system/types";

const Link = { Next: 0, Previous: 4 } as const;
const Entry = { Key: 0, Data: 4, Bytes: 8 } as const;
const Action = { Find: 0, Enter: 1 } as const;
/** hsearch takes its ENTRY by value in two words, so the action is the third argument. */
const ACTION_ARGUMENT = 2;

/** insque and remque on the doubly linked list of {next, previous} elements. */
function queueImports(cpu: GuestMemory): Record<string, SystemImport> {
  return {
    _insque: (a) => {
      const element = a(0),
        predecessor = a(1);
      if (!predecessor) {
        write32(cpu, element + Link.Next, 0);
        write32(cpu, element + Link.Previous, 0);
        return;
      }
      const next = read32(cpu, predecessor + Link.Next);
      write32(cpu, element + Link.Next, next);
      write32(cpu, element + Link.Previous, predecessor);
      write32(cpu, predecessor + Link.Next, element);
      if (next) write32(cpu, next + Link.Previous, element);
    },
    _remque: (a) => {
      const next = read32(cpu, a(0) + Link.Next),
        previous = read32(cpu, a(0) + Link.Previous);
      if (next) write32(cpu, next + Link.Previous, previous);
      if (previous) write32(cpu, previous + Link.Next, next);
    },
  };
}

/** hcreate, hsearch and hdestroy: one table keyed by the C string; entries are copies of the ENTRY. The size hint is not a limit. */
function hashImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  let table: Map<string, number> | undefined;
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return 0;
  };
  return {
    _hcreate: () => {
      table = new Map();
      return 1;
    },
    _hdestroy: () => {
      for (const entry of table?.values() ?? []) heap.free(entry);
      table = undefined;
    },
    _hsearch: (a) => {
      if (!table) return fail(Errno.NoSuchProcess);
      const key = readString(cpu, a(Entry.Key)),
        existing = table.get(key);
      if (existing) return existing;
      if (a(ACTION_ARGUMENT) !== Action.Enter) return fail(Errno.NoSuchProcess);
      const entry = heap.zero(Entry.Bytes);
      write32(cpu, entry + Entry.Key, a(Entry.Key));
      write32(cpu, entry + Entry.Data, a(1));
      table.set(key, entry);
      return entry;
    },
  };
}

export function listImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  return { ...queueImports(cpu), ...hashImports(cpu, heap, errno) };
}
