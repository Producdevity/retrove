import type { Entry, Equality } from "./object-index";
import { ObjectIndex } from "./object-index";

interface Cached {
  value: number;
  cost: number;
}
export interface CacheOwner {
  /** Called before an object leaves the cache, then the cache releases the key and the value. */
  evicting(value: number): Promise<void>;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  /** Whether a value's content was discarded, for objects implementing NSDiscardableContent. */
  discarded(value: number): Promise<boolean>;
}
/** One NSCache: least recently used objects leave first once a count or cost limit is exceeded. */
export class ObjectCache {
  private readonly index: ObjectIndex<Cached>;
  private totalCost = 0;
  countLimit = 0;
  costLimit = 0;
  evictsDiscardedContent = true;
  constructor(
    equality: Equality,
    private readonly owner: CacheOwner,
  ) {
    this.index = new ObjectIndex(equality);
  }
  get count(): number {
    return this.index.size;
  }
  async get(key: number): Promise<number> {
    const entry = await this.index.find(key);
    if (!entry) return 0;
    if (this.evictsDiscardedContent && (await this.owner.discarded(entry.value.value))) {
      await this.evict(entry);
      return 0;
    }
    this.index.touch(entry);
    return entry.value.value;
  }
  async set(key: number, value: number, cost: number): Promise<void> {
    const existing = await this.index.find(key);
    if (existing) {
      const old = existing.value;
      this.totalCost += cost - old.cost;
      existing.value = { value: this.owner.retain(value), cost };
      this.index.touch(existing);
      await this.owner.release(old.value);
    } else {
      this.index.add(this.owner.retain(key), { value: this.owner.retain(value), cost });
      this.totalCost += cost;
    }
    await this.trim();
  }
  private overLimit(): boolean {
    return (
      (this.countLimit > 0 && this.index.size > this.countLimit) ||
      (this.costLimit > 0 && this.totalCost > this.costLimit)
    );
  }
  async trim(): Promise<void> {
    while (this.overLimit()) {
      const oldest = this.index.entries()[0];
      if (!oldest) return;
      await this.evict(oldest);
    }
  }
  private async evict(entry: Entry<Cached>): Promise<void> {
    if (!this.index.remove(entry)) return;
    this.totalCost -= entry.value.cost;
    await this.owner.evicting(entry.value.value);
    await this.owner.release(entry.value.value);
    await this.owner.release(entry.pointer);
  }
  async remove(key: number): Promise<void> {
    const entry = await this.index.find(key);
    if (entry) await this.evict(entry);
  }
  async clear(): Promise<void> {
    for (const entry of this.index.entries()) await this.evict(entry);
  }
}
