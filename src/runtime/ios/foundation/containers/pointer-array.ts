import { ExceptionName, GuestRaise } from "../exceptions";
import type { PointerBehaviour } from "./behaviour";
import { WeakPointers, type WeakHolder } from "./lifetimes";
import type { PointerFunctionsState } from "./pointer-options";

/** One NSPointerArray: ordered slots that may hold NULL. */
export class PointerArray implements WeakHolder {
  private slots: number[] = [];
  private readonly weak = new WeakPointers();
  constructor(
    readonly functions: PointerFunctionsState,
    private readonly behaviour: PointerBehaviour,
    private readonly isLive: (pointer: number) => boolean,
  ) {}
  get isWeak(): boolean {
    return this.behaviour.weak;
  }
  forget(pointer: number): void {
    if (!this.weak.has(pointer)) return;
    this.slots = this.slots.map((slot) => (slot === pointer ? 0 : slot));
    this.weak.clear();
    for (const slot of this.slots) if (slot) this.weak.add(slot);
  }
  private purge(): void {
    if (!this.behaviour.weak) return;
    for (const pointer of this.weak.pointers()) if (!this.isLive(pointer)) this.forget(pointer);
  }
  get count(): number {
    return this.slots.length;
  }
  all(): number[] {
    this.purge();
    return [...this.slots];
  }
  private check(index: number, limit: number, selector: string): void {
    if (index < 0 || index >= limit)
      throw new GuestRaise(
        ExceptionName.Range,
        `*** -[NSConcretePointerArray ${selector}]: attempt to access pointer at index ${index} beyond bounds ${this.slots.length}`,
      );
  }
  at(index: number): number {
    this.purge();
    this.check(index, this.slots.length, "pointerAtIndex:");
    return this.slots[index] ?? 0;
  }
  private async hold(pointer: number): Promise<number> {
    if (!pointer) return 0;
    const stored = await this.behaviour.acquire(pointer);
    if (this.behaviour.weak) this.weak.add(stored);
    return stored;
  }
  private async drop(pointer: number): Promise<void> {
    if (!pointer) return;
    if (this.behaviour.weak) this.weak.remove(pointer);
    await this.behaviour.relinquish(pointer);
  }
  async insert(pointer: number, index: number): Promise<void> {
    this.check(index, this.slots.length + 1, "insertPointer:atIndex:");
    this.slots.splice(index, 0, await this.hold(pointer));
  }
  async replace(index: number, pointer: number): Promise<void> {
    this.check(index, this.slots.length, "replacePointerAtIndex:withPointer:");
    const next = await this.hold(pointer);
    const old = this.slots[index] ?? 0;
    this.slots[index] = next;
    await this.drop(old);
  }
  async removeAt(index: number): Promise<void> {
    this.check(index, this.slots.length, "removePointerAtIndex:");
    const [old] = this.slots.splice(index, 1);
    await this.drop(old ?? 0);
  }
  async resize(count: number): Promise<void> {
    if (count < 0)
      throw new GuestRaise(ExceptionName.InvalidArgument, "Invalid NSPointerArray count");
    for (const old of this.slots.splice(count)) await this.drop(old);
    while (this.slots.length < count) this.slots.push(0);
  }
  compact(): void {
    this.purge();
    this.slots = this.slots.filter(Boolean);
  }
  async clear(): Promise<void> {
    await this.resize(0);
  }
}
