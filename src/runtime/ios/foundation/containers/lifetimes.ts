import type { ObjectLifetime } from "../host/types";

/** A collection that holds pointers it does not own and must drop them as the objects die. */
export interface WeakHolder {
  forget(pointer: number): void;
}
/** Tells weak collections when an object is freed. */
export class Lifetimes {
  private readonly holders = new Set<WeakHolder>();
  constructor(private readonly lifetime: ObjectLifetime) {
    lifetime.onDestroy((pointer) => {
      for (const holder of this.holders) holder.forget(pointer);
    });
  }
  /** False once an object's retain count reached zero; pointers the runtime does not own stay live. */
  readonly isLive = (pointer: number): boolean =>
    (this.lifetime.owned.get(pointer)?.count ?? 1) > 0;
  watch(holder: WeakHolder): void {
    this.holders.add(holder);
  }
  unwatch(holder: WeakHolder): void {
    this.holders.delete(holder);
  }
}
/** Counts the weak pointers a collection holds so a dying object is found without scanning. */
export class WeakPointers {
  private readonly counts = new Map<number, number>();
  add(pointer: number): void {
    this.counts.set(pointer, (this.counts.get(pointer) ?? 0) + 1);
  }
  remove(pointer: number): void {
    const count = (this.counts.get(pointer) ?? 0) - 1;
    if (count > 0) this.counts.set(pointer, count);
    else this.counts.delete(pointer);
  }
  has(pointer: number): boolean {
    return this.counts.has(pointer);
  }
  pointers(): number[] {
    return [...this.counts.keys()];
  }
  clear(): void {
    this.counts.clear();
  }
}
