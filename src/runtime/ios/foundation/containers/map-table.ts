import { ExceptionName, GuestRaise } from "../exceptions";
import type { PointerBehaviour } from "./behaviour";
import { WeakPointers, type WeakHolder } from "./lifetimes";
import { ObjectIndex, type Entry } from "./object-index";
import type { PointerFunctionsState } from "./pointer-options";

interface Slot {
  value: number;
}
interface MapSide {
  readonly functions: PointerFunctionsState;
  readonly behaviour: PointerBehaviour;
}
/** One NSMapTable: keys and values held according to their own pointer functions. */
export class MapTable implements WeakHolder {
  private readonly index: ObjectIndex<Slot>;
  private readonly weak = new WeakPointers();
  private readonly deferred: Promise<void>[] = [];
  constructor(
    readonly keys: MapSide,
    readonly values: MapSide,
    private readonly isLive: (pointer: number) => boolean,
  ) {
    this.index = new ObjectIndex(keys.behaviour.equality);
  }
  get isWeak(): boolean {
    return this.keys.behaviour.weak || this.values.behaviour.weak;
  }
  forget(pointer: number): void {
    if (!this.weak.has(pointer)) return;
    for (const entry of this.index.entries())
      if (entry.pointer === pointer || entry.value.value === pointer) this.detach(entry);
  }
  /** Removes an entry; what the table still owns is released on the next operation. */
  private detach(entry: Entry<Slot>): void {
    this.index.remove(entry);
    if (this.keys.behaviour.weak) this.weak.remove(entry.pointer);
    if (this.values.behaviour.weak) this.weak.remove(entry.value.value);
    this.deferred.push(this.release(entry));
  }
  private async release(entry: Entry<Slot>): Promise<void> {
    if (!this.keys.behaviour.weak || this.isLive(entry.pointer))
      await this.keys.behaviour.relinquish(entry.pointer);
    if (!this.values.behaviour.weak || this.isLive(entry.value.value))
      await this.values.behaviour.relinquish(entry.value.value);
  }
  async settle(): Promise<void> {
    if (this.isWeak)
      for (const entry of this.index.entries())
        if (!this.isLive(entry.pointer) || !this.isLive(entry.value.value)) this.detach(entry);
    await Promise.all(this.deferred.splice(0));
  }
  async count(): Promise<number> {
    await this.settle();
    return this.index.size;
  }
  async entries(): Promise<[number, number][]> {
    await this.settle();
    return this.index.entries().map((entry) => [entry.pointer, entry.value.value]);
  }
  async get(key: number): Promise<number> {
    await this.settle();
    return (await this.index.find(key))?.value.value ?? 0;
  }
  async set(key: number, value: number): Promise<void> {
    if (!key)
      throw new GuestRaise(ExceptionName.InvalidArgument, "Cannot set a nil key in NSMapTable");
    await this.settle();
    const existing = await this.index.find(key);
    if (!value) {
      if (existing) await this.removeEntry(existing);
      return;
    }
    const stored = await this.values.behaviour.acquire(value);
    if (existing) {
      const old = existing.value.value;
      if (this.values.behaviour.weak) {
        this.weak.remove(old);
        this.weak.add(stored);
      }
      existing.value.value = stored;
      await this.values.behaviour.relinquish(old);
      return;
    }
    const storedKey = await this.keys.behaviour.acquire(key);
    this.index.add(storedKey, { value: stored });
    if (this.keys.behaviour.weak) this.weak.add(storedKey);
    if (this.values.behaviour.weak) this.weak.add(stored);
  }
  private async removeEntry(entry: Entry<Slot>): Promise<void> {
    this.index.remove(entry);
    if (this.keys.behaviour.weak) this.weak.remove(entry.pointer);
    if (this.values.behaviour.weak) this.weak.remove(entry.value.value);
    await this.release(entry);
  }
  async remove(key: number): Promise<boolean> {
    await this.settle();
    const entry = await this.index.find(key);
    if (entry) await this.removeEntry(entry);
    return Boolean(entry);
  }
  async clear(): Promise<boolean> {
    await this.settle();
    const entries = this.index.clear();
    this.weak.clear();
    for (const entry of entries) await this.release(entry);
    return entries.length > 0;
  }
}
