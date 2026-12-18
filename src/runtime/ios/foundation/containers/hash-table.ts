import { ExceptionName, GuestRaise } from "../exceptions";
import type { PointerBehaviour } from "./behaviour";
import { WeakPointers, type WeakHolder } from "./lifetimes";
import { ObjectIndex } from "./object-index";
import type { PointerFunctionsState } from "./pointer-options";

/** One NSHashTable: members held according to its pointer functions. */
export class HashTable implements WeakHolder {
  private readonly index: ObjectIndex<undefined>;
  private readonly weak = new WeakPointers();
  constructor(
    readonly functions: PointerFunctionsState,
    private readonly behaviour: PointerBehaviour,
    private readonly isLive: (pointer: number) => boolean,
  ) {
    this.index = new ObjectIndex(behaviour.equality);
  }
  get isWeak(): boolean {
    return this.behaviour.weak;
  }
  forget(pointer: number): void {
    if (this.weak.has(pointer)) this.drop(pointer);
  }
  private drop(pointer: number): void {
    for (const entry of this.index.entries())
      if (entry.pointer === pointer) {
        this.index.remove(entry);
        if (this.behaviour.weak) this.weak.remove(pointer);
      }
  }
  /** Weak members whose object is already deallocating no longer count. */
  private purge(): void {
    if (!this.behaviour.weak) return;
    for (const pointer of this.weak.pointers()) if (!this.isLive(pointer)) this.drop(pointer);
  }
  members(): number[] {
    this.purge();
    return this.index.entries().map((entry) => entry.pointer);
  }
  get count(): number {
    this.purge();
    return this.index.size;
  }
  async member(pointer: number): Promise<number> {
    this.purge();
    return (await this.index.find(pointer))?.pointer ?? 0;
  }
  /** Whether the table changed. */
  async add(pointer: number): Promise<boolean> {
    if (!pointer)
      throw new GuestRaise(ExceptionName.InvalidArgument, "Cannot add a nil member to NSHashTable");
    this.purge();
    if (await this.index.find(pointer)) return false;
    const stored = await this.behaviour.acquire(pointer);
    this.index.add(stored, undefined);
    if (this.behaviour.weak) this.weak.add(stored);
    return true;
  }
  async remove(pointer: number): Promise<boolean> {
    const entry = await this.index.find(pointer);
    if (!entry) return false;
    this.index.remove(entry);
    if (this.behaviour.weak) this.weak.remove(entry.pointer);
    await this.behaviour.relinquish(entry.pointer);
    return true;
  }
  async clear(): Promise<boolean> {
    const removed = this.index.clear();
    this.weak.clear();
    for (const entry of removed) await this.behaviour.relinquish(entry.pointer);
    return removed.length > 0;
  }
  async equalTo(other: HashTable): Promise<boolean> {
    return this.count === other.count && (await this.isSubsetOf(other));
  }
  async isSubsetOf(other: HashTable): Promise<boolean> {
    for (const pointer of this.members()) if (!(await other.member(pointer))) return false;
    return true;
  }
  async intersects(other: HashTable): Promise<boolean> {
    for (const pointer of this.members()) if (await other.member(pointer)) return true;
    return false;
  }
}
