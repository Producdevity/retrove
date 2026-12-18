import type { Callbacks } from "./callbacks";

export interface Entry {
  key: number;
  value: number;
}
/**
 * The storage behind NSCreateMapTable and NSCreateHashTable. A hash table has no value
 * callbacks and stores each member as both key and value.
 */
export class PointerTable {
  private readonly buckets = new Map<number, Entry[]>();
  private size = 0;
  constructor(
    readonly keys: Callbacks,
    readonly values: Callbacks | undefined,
    /** The key the table rejects: notAKeyMarker for maps, NULL for hash tables. */
    readonly marker: number,
  ) {}
  get count(): number {
    return this.size;
  }
  entries(): Entry[] {
    return [...this.buckets.values()].flat();
  }
  async find(key: number): Promise<Entry | undefined> {
    for (const entry of this.buckets.get(await this.keys.hash(key)) ?? [])
      if (entry.key === key || (await this.keys.equal(entry.key, key))) return entry;
    return undefined;
  }
  async add(key: number, value: number): Promise<void> {
    await this.keys.retain(key);
    if (this.values) await this.values.retain(value);
    const hash = await this.keys.hash(key);
    const bucket = this.buckets.get(hash) ?? [];
    bucket.push({ key, value: this.values ? value : key });
    this.buckets.set(hash, bucket);
    this.size++;
  }
  async replaceValue(entry: Entry, value: number): Promise<void> {
    if (!this.values) throw new Error("Hash tables have no values");
    await this.values.retain(value);
    const previous = entry.value;
    entry.value = value;
    await this.values.release(previous);
  }
  /** NSHashInsert keeps the new member and releases the one it replaces. */
  async replaceMember(entry: Entry, member: number): Promise<void> {
    await this.keys.retain(member);
    const previous = entry.key;
    entry.key = member;
    entry.value = member;
    await this.keys.release(previous);
  }
  async remove(entry: Entry): Promise<void> {
    for (const [hash, bucket] of this.buckets) {
      const index = bucket.indexOf(entry);
      if (index < 0) continue;
      bucket.splice(index, 1);
      if (!bucket.length) this.buckets.delete(hash);
      this.size--;
      await this.relinquish(entry);
      return;
    }
  }
  async clear(): Promise<void> {
    const entries = this.entries();
    this.buckets.clear();
    this.size = 0;
    for (const entry of entries) await this.relinquish(entry);
  }
  private async relinquish(entry: Entry): Promise<void> {
    await this.keys.release(entry.key);
    if (this.values) await this.values.release(entry.value);
  }
}
