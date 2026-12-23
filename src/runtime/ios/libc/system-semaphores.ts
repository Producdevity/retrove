import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { asWait } from "../threads/thread-types";
import type { GuestHeap, GuestImport } from "./guest-imports";

const SEM_FAILED = 0xffff_ffff;
const SEM_VALUE_MAX = 32767;
const NAME_LIMIT = 31;
const OpenFlag = { Create: 0x200, Exclusive: 0x800 } as const;
const Arg = { Flags: 1, Value: 3 } as const;
const HANDLE_BYTES = 4;

interface Semaphore {
  count: number;
  opened: number;
}

class SemaphoreTable {
  readonly #names = new Map<string, Semaphore>();
  readonly #handles = new Map<number, Semaphore>();
  constructor(private readonly heap: GuestHeap) {}
  named(name: string): Semaphore | undefined {
    return this.#names.get(name);
  }
  get(handle: number): Semaphore | undefined {
    return this.#handles.get(handle);
  }
  create(name: string, count: number): Semaphore {
    const semaphore = { count, opened: 0 };
    this.#names.set(name, semaphore);
    return semaphore;
  }
  /** The process's one handle to a semaphore, or zero when the heap has no room for it. */
  open(semaphore: Semaphore): number {
    const known = [...this.#handles].find(([, open]) => open === semaphore)?.[0];
    const handle = known ?? this.heap.zero(HANDLE_BYTES);
    if (!handle) return 0;
    semaphore.opened++;
    this.#handles.set(handle, semaphore);
    return handle;
  }
  close(handle: number): boolean {
    const semaphore = this.#handles.get(handle);
    if (!semaphore) return false;
    if (--semaphore.opened === 0) {
      this.#handles.delete(handle);
      this.heap.free(handle);
    }
    return true;
  }
  unlink(name: string): boolean {
    return this.#names.delete(name);
  }
}

function take(semaphore: Semaphore): number | undefined {
  if (!semaphore.count) return undefined;
  semaphore.count--;
  return 0;
}

/** Darwin's POSIX semaphores: named ones work, while sem_init and its family are not implemented. */
export function semaphoreImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, GuestImport> {
  const table = new SemaphoreTable(heap);
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const refuse = (code: number): number => {
    fail(code);
    return SEM_FAILED;
  };
  const on =
    (use: (semaphore: Semaphore, handle: number) => ReturnType<GuestImport>): GuestImport =>
    (a) => {
      const semaphore = table.get(a(0));
      return semaphore ? use(semaphore, a(0)) : fail(Errno.Invalid);
    };
  const unimplemented: GuestImport = () => fail(Errno.NotImplemented);
  return {
    _sem_open: (a) => {
      const name = readString(cpu, a(0)),
        flags = a(Arg.Flags),
        found = table.named(name);
      if (!name) return refuse(Errno.Invalid);
      if (name.length > NAME_LIMIT) return refuse(Errno.NameTooLong);
      if (!found && !(flags & OpenFlag.Create)) return refuse(Errno.NoEntry);
      if (found && flags & OpenFlag.Create && flags & OpenFlag.Exclusive)
        return refuse(Errno.Exists);
      if (!found && a(Arg.Value) > SEM_VALUE_MAX) return refuse(Errno.Invalid);
      return table.open(found ?? table.create(name, a(Arg.Value))) || refuse(Errno.NoMemory);
    },
    _sem_close: (a) => (table.close(a(0)) ? 0 : fail(Errno.Invalid)),
    _sem_unlink: (a) => (table.unlink(readString(cpu, a(0))) ? 0 : fail(Errno.NoEntry)),
    _sem_wait: on((semaphore, handle) => {
      const closed = (): boolean => table.get(handle) !== semaphore;
      const wait = () => take(semaphore) ?? (closed() ? fail(Errno.Invalid) : undefined);
      return asWait(wait, () => -1);
    }),
    _sem_trywait: on((semaphore) => take(semaphore) ?? fail(Errno.WouldBlock)),
    _sem_post: on((semaphore) => {
      if (semaphore.count === SEM_VALUE_MAX) return fail(Errno.Overflow);
      semaphore.count++;
      return 0;
    }),
    _sem_init: unimplemented,
    _sem_destroy: unimplemented,
    _sem_getvalue: unimplemented,
  };
}
