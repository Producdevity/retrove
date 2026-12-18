export interface ProgressEntry {
  total: bigint;
  completed: bigint;
  parent: number;
  /** Units of the parent this child accounts for until it finishes; 0 once folded in. */
  pending: bigint;
  children: Set<number>;
  cancellable: boolean;
  pausable: boolean;
  cancelled: boolean;
  paused: boolean;
}
const ZERO = BigInt(0);
export const newEntry = (): ProgressEntry => ({
  total: ZERO,
  completed: ZERO,
  parent: 0,
  pending: ZERO,
  children: new Set(),
  cancellable: true,
  pausable: true,
  cancelled: false,
  paused: false,
});
/** The progress hierarchy: fractions of children count toward their parent until they finish. */
export class ProgressTree {
  readonly entries = new Map<number, ProgressEntry>();
  add(pointer: number): ProgressEntry {
    const entry = newEntry();
    this.entries.set(pointer, entry);
    return entry;
  }
  get(pointer: number): ProgressEntry | undefined {
    return this.entries.get(pointer);
  }
  isIndeterminate(entry: ProgressEntry): boolean {
    return entry.total < ZERO || entry.completed < ZERO;
  }
  isFinished(entry: ProgressEntry): boolean {
    return !this.isIndeterminate(entry) && entry.completed >= entry.total;
  }
  fraction(entry: ProgressEntry): number {
    if (this.isIndeterminate(entry) || entry.total === ZERO) return 0;
    let done = Number(entry.completed);
    for (const child of entry.children) {
      const found = this.entries.get(child);
      if (found && found.pending > ZERO) done += Number(found.pending) * this.fraction(found);
    }
    return Math.min(1, done / Number(entry.total));
  }
  attach(child: number, parent: number, pending: bigint): void {
    const entry = this.entries.get(child);
    const owner = this.entries.get(parent);
    if (!entry || !owner) return;
    entry.parent = parent;
    entry.pending = pending;
    owner.children.add(child);
  }
  detach(pointer: number): void {
    const entry = this.entries.get(pointer);
    if (!entry) return;
    this.entries.get(entry.parent)?.children.delete(pointer);
    entry.parent = 0;
    entry.pending = ZERO;
  }
  /** Folds a finished child's share into its parent; returns the parents whose completed count changed. */
  settle(pointer: number): number[] {
    const changed: number[] = [];
    for (let at = pointer; at;) {
      const entry = this.entries.get(at);
      const owner = entry && this.entries.get(entry.parent);
      if (!entry || !owner || entry.pending === ZERO || !this.isFinished(entry)) break;
      owner.completed += entry.pending;
      entry.pending = ZERO;
      changed.push(entry.parent);
      at = entry.parent;
    }
    return changed;
  }
  /** Marks a progress and its descendants, returning those that changed. */
  mark(pointer: number, flag: "cancelled" | "paused", value: boolean): number[] {
    const entry = this.entries.get(pointer);
    if (!entry || entry[flag] === value) return [];
    entry[flag] = value;
    const changed = [pointer];
    for (const child of entry.children) changed.push(...this.mark(child, flag, value));
    return changed;
  }
  /** Every progress whose fraction depends on this one, itself first. */
  ancestors(pointer: number): number[] {
    const chain: number[] = [];
    for (let at = pointer; at; at = this.entries.get(at)?.parent ?? 0) chain.push(at);
    return chain;
  }
}
