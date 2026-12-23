import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import { PAGE_BYTES } from "../darwin-memory";
import { mapped } from "../system/memory-protection";
import type { SystemImport } from "../system/types";
import { Kern, TASK_PORT } from "./constants";

interface MachMemory extends GuestMemory {
  protect(address: number, size: number, permissions: number): void;
}
/** The anonymous mappings the task's allocations come from. */
export interface Mappings {
  /** Maps zeroed read-write pages near `hint`; undefined when no gap is large enough. */
  map(hint: number, size: number): number | undefined;
  /** False for a range outside the area mappings live in. */
  unmap(address: number, size: number): boolean;
}
const ANYWHERE = 1;
const PROTECTION_MASK = 7;
const Arg = { Task: 0, Address: 1, Size: 2, Fourth: 3, Fifth: 4 } as const;

const pageDown = (address: number): number => address - (address % PAGE_BYTES);
const pageUp = (address: number): number => Math.ceil(address / PAGE_BYTES) * PAGE_BYTES;

/** vm_allocate and its relatives over the task's own address space. */
export function machMemoryImports(
  cpu: MachMemory,
  mappings: Mappings,
): Record<string, SystemImport> {
  const own =
    (body: (a: GuestArguments) => number): SystemImport =>
    (a) =>
      a(Arg.Task) === TASK_PORT ? body(a) : Kern.SendInvalidDest;
  const copy = (from: number, size: number, to: number): number => {
    if (!mapped(cpu, from, size) || !mapped(cpu, to, size)) return Kern.InvalidAddress;
    if (size) cpu.write(to, cpu.read(from, size).slice());
    return 0;
  };
  return {
    _vm_allocate: own((a) => {
      const at = a(Arg.Address),
        size = pageUp(a(Arg.Size)),
        anywhere = (a(Arg.Fourth) & ANYWHERE) !== 0,
        wanted = anywhere ? 0 : pageDown(read32(cpu, at));
      if (!size) {
        write32(cpu, at, 0);
        return 0;
      }
      const address = mappings.map(wanted, size);
      if (address === undefined) return Kern.NoSpace;
      if (!anywhere && address !== wanted) {
        mappings.unmap(address, size);
        return Kern.NoSpace;
      }
      write32(cpu, at, address);
      return 0;
    }),
    _vm_deallocate: own((a) => {
      const start = pageDown(a(Arg.Address)),
        size = pageUp(a(Arg.Address) + a(Arg.Size)) - start;
      if (!a(Arg.Size)) return 0;
      return mappings.unmap(start, size) ? 0 : Kern.InvalidAddress;
    }),
    _vm_protect: own((a) => {
      const start = pageDown(a(Arg.Address)),
        size = pageUp(a(Arg.Address) + a(Arg.Size)) - start,
        protection = a(Arg.Fifth);
      if (protection & ~PROTECTION_MASK) return Kern.InvalidArgument;
      if (!a(Arg.Size)) return 0;
      if (!mapped(cpu, start, size)) return Kern.InvalidAddress;
      if (a(Arg.Fourth)) throw new Error("vm_protect cannot change a maximum protection");
      cpu.protect(start, size, protection);
      return 0;
    }),
    _vm_read_overwrite: own((a) => {
      const status = copy(a(Arg.Address), a(Arg.Size), a(Arg.Fourth));
      if (!status) write32(cpu, a(Arg.Fifth), a(Arg.Size));
      return status;
    }),
    _vm_read: own((a) => {
      const size = a(Arg.Size);
      if (!mapped(cpu, a(Arg.Address), size)) return Kern.InvalidAddress;
      const pages = size ? mappings.map(0, pageUp(size)) : 0;
      if (pages === undefined) return Kern.NoSpace;
      if (size) cpu.write(pages, cpu.read(a(Arg.Address), size).slice());
      write32(cpu, a(Arg.Fourth), pages);
      write32(cpu, a(Arg.Fifth), size);
      return 0;
    }),
    _vm_write: own((a) => copy(a(Arg.Size), a(Arg.Fourth), a(Arg.Address))),
    _vm_copy: own((a) => copy(a(Arg.Address), a(Arg.Size), a(Arg.Fourth))),
  };
}
