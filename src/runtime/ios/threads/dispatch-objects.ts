import type { GuestHeap } from "../libc/guest-imports";

const HANDLE_BYTES = 16;

export type DispatchHeap = Pick<GuestHeap, "zero" | "alloc" | "free" | "string">;

/** What every dispatch object shares: its guest handle, retain count, context and finalizer. */
export abstract class DispatchObject {
  refs = 1;
  context = 0;
  finalizer = 0;
  /** Gives back what the object holds, once nothing holds the object. */
  readonly dispose?: () => Promise<void>;
  constructor(
    readonly handle: number,
    /** Root queues are never deallocated. */
    readonly permanent = false,
  ) {}
}

/** The live dispatch objects by guest handle. */
export class ObjectTable {
  readonly #objects = new Map<number, DispatchObject>();
  constructor(readonly heap: DispatchHeap) {}
  create<T extends DispatchObject>(build: (handle: number) => T): T {
    const handle = this.heap.zero(HANDLE_BYTES);
    if (!handle) throw new Error("Guest dispatch object allocation failed");
    const object = build(handle);
    this.#objects.set(handle, object);
    return object;
  }
  find<T extends DispatchObject>(
    handle: number,
    is: (object: DispatchObject) => object is T,
  ): T | undefined {
    const object = this.#objects.get(handle);
    return object && is(object) ? object : undefined;
  }
  get(handle: number): DispatchObject | undefined {
    return this.#objects.get(handle);
  }
  retain(object: DispatchObject): void {
    if (!object.permanent) object.refs++;
  }
  /** Drops one reference; true when it was the last and the handle is gone. */
  release(object: DispatchObject): boolean {
    if (object.permanent || --object.refs > 0) return false;
    this.#objects.delete(object.handle);
    this.heap.free(object.handle);
    return true;
  }
}
