/** How a collection decides that two stored pointers are the same member. */
export interface Equality {
  /** A key shared by every pointer equal to this one, or undefined when only pairwise comparison can tell. */
  key(pointer: number): string | undefined;
  equal(stored: number, probe: number): Promise<boolean>;
}
export interface Entry<T> {
  readonly pointer: number;
  readonly key: string | undefined;
  value: T;
}
/** Members in insertion order with constant-time lookup wherever the equality offers a key. */
export class ObjectIndex<T> {
  private readonly all = new Set<Entry<T>>();
  private readonly keyed = new Map<string, Entry<T>>();
  constructor(private readonly equality: Equality) {}
  get size(): number {
    return this.all.size;
  }
  entries(): Entry<T>[] {
    return [...this.all];
  }
  async find(pointer: number): Promise<Entry<T> | undefined> {
    const key = this.equality.key(pointer);
    if (key !== undefined) return this.keyed.get(key);
    for (const entry of this.all) {
      if (entry.key !== undefined) continue;
      if (entry.pointer === pointer || (await this.equality.equal(entry.pointer, pointer)))
        return entry;
    }
    return undefined;
  }
  add(pointer: number, value: T): Entry<T> {
    const entry: Entry<T> = { pointer, key: this.equality.key(pointer), value };
    this.all.add(entry);
    if (entry.key !== undefined) this.keyed.set(entry.key, entry);
    return entry;
  }
  /** Whether the entry was still a member. */
  remove(entry: Entry<T>): boolean {
    if (entry.key !== undefined && this.keyed.get(entry.key) === entry)
      this.keyed.delete(entry.key);
    return this.all.delete(entry);
  }
  /** Moves a member to the end of the order. */
  touch(entry: Entry<T>): void {
    if (this.all.delete(entry)) this.all.add(entry);
  }
  clear(): Entry<T>[] {
    const removed = [...this.all];
    this.all.clear();
    this.keyed.clear();
    return removed;
  }
}
