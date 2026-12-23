/** Hands out function table slots and takes them back, so the table stops growing in long play. */
export class TableSlots {
  readonly #free: number[] = [];
  /** Slots from here to the table's end were never handed out since the last reset. */
  #next = 0;
  constructor(private readonly table: WebAssembly.Table) {}
  /** Slots for `count` functions, freed ones first; the caller sets what they hold. */
  take(count: number): number[] {
    const slots = this.#free.splice(-count, count);
    const missing = this.#next + count - slots.length - this.table.length;
    if (missing > 0) this.table.grow(missing);
    while (slots.length < count) slots.push(this.#next++);
    return slots;
  }
  /** Takes back slots that no thread can reach any more. */
  free(slots: readonly number[]): void {
    for (const slot of slots) this.#free.push(slot);
  }
  /** Every module was dropped and every thread left its code. */
  reset(): void {
    this.#free.length = 0;
    this.#next = 0;
  }
}
