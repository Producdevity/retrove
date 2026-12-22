import type { GuestHeap } from "../ios/libc/guest-imports";
import { write32, type GuestMemory } from "../memory/guest-memory";
import type { CallSite } from "./exception-table";

/** Bytes before each thrown object; the guest passes this header address to the unwinder. */
export const EXCEPTION_HEADER = 32;
const RESERVE_BYTES = 256;
/** __cxa_eh_globals: the caught list, which stays null here, then the uncaught count. */
const GLOBALS_BYTES = 8;
const UNCAUGHT_COUNT = 4;

type Pad = CallSite & { readonly frame: number };
export interface GuestException {
  readonly object: number;
  readonly header: number;
  /** The exception whose object this one shares, for one rethrown from an exception_ptr. */
  readonly primary: GuestException | undefined;
  /** The throw itself plus every exception_ptr. */
  references: number;
  handlers: number;
  type: number;
  destroy: number;
  objcObject?: number;
  pads: Pad[];
  adjusted: number | undefined;
}

/** Live exceptions and, for each guest thread, the ones it is catching and its uncaught count. */
export class ExceptionStore {
  readonly #memory: GuestMemory;
  readonly #heap: GuestHeap;
  readonly #thread: () => number;
  readonly #exceptions = new Map<number, GuestException>();
  readonly #caught = new Map<number, GuestException[]>();
  readonly #uncaught = new Map<number, number>();
  readonly #globals = new Map<number, number>();
  // Like libc++abi's emergency exception allocator, retain a small buffer so
  // operator new can still throw bad_alloc after the primary heap is full.
  readonly #reserve: number;
  constructor(memory: GuestMemory, heap: GuestHeap, thread: () => number) {
    this.#memory = memory;
    this.#heap = heap;
    this.#thread = thread;
    this.#reserve = heap.zero(RESERVE_BYTES);
  }
  find(header: number): GuestException {
    const e = this.#exceptions.get(header);
    if (!e) throw new Error("Unknown guest C++ exception");
    return e;
  }
  #header(size: number): number {
    const header = this.#heap.zero(size),
      reserve = this.#reserve;
    if (header) return header;
    if (size > RESERVE_BYTES || !reserve || this.#exceptions.has(reserve))
      throw new Error("Guest heap exhausted allocating C++ exception");
    this.#memory.write(reserve, new Uint8Array(size));
    return reserve;
  }
  #add(header: number, object: number, primary?: GuestException): GuestException {
    const exception: GuestException = {
      ...{ object, header, primary, references: 0, handlers: 0 },
      ...{ type: primary?.type ?? 0, destroy: 0, pads: [], adjusted: undefined },
    };
    this.#exceptions.set(header, exception);
    return exception;
  }
  allocate(bytes: number): number {
    const header = this.#header(EXCEPTION_HEADER + Math.max(1, bytes));
    return this.#add(header, header + EXCEPTION_HEADER).object;
  }
  /** A second exception over `primary`'s object, which stays alive until both are caught. */
  dependent(primary: GuestException): GuestException {
    primary.references++;
    const shared = this.#add(this.#header(EXCEPTION_HEADER), primary.object, primary);
    if (primary.objcObject !== undefined) shared.objcObject = primary.objcObject;
    return shared;
  }
  free(header: number): void {
    if (!this.#exceptions.delete(header)) return;
    if (header !== this.#reserve) this.#heap.free(header);
  }
  current(): GuestException | undefined {
    return this.#caught.get(this.#thread())?.at(-1);
  }
  push(exception: GuestException): void {
    const id = this.#thread(),
      stack = this.#caught.get(id) ?? [];
    if (stack.at(-1) !== exception) stack.push(exception);
    this.#caught.set(id, stack);
  }
  pop(): void {
    const id = this.#thread(),
      stack = this.#caught.get(id);
    stack?.pop();
    if (!stack?.length) this.#caught.delete(id);
  }
  uncaught(): number {
    return this.#uncaught.get(this.#thread()) ?? 0;
  }
  countUncaught(change: 1 | -1): void {
    const count = Math.max(0, this.uncaught() + change),
      globals = this.#globals.get(this.#thread());
    this.#uncaught.set(this.#thread(), count);
    if (globals) write32(this.#memory, globals + UNCAUGHT_COUNT, count);
  }
  /** __cxa_get_globals: this thread's counters as the guest runtime reads them. */
  globals(): number {
    const id = this.#thread();
    let address = this.#globals.get(id);
    if (address === undefined) {
      address = this.#heap.zero(GLOBALS_BYTES);
      if (address) write32(this.#memory, address + UNCAUGHT_COUNT, this.uncaught());
      this.#globals.set(id, address);
    }
    return address;
  }
}
