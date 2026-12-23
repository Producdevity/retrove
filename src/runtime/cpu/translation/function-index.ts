import type { StateLayout } from "./layout";
import type { FunctionRange } from "./translation-types";

const HALFWORD_BYTES = 2;
const THUMB_BIT = 1;

/** Main-executable halfword -> function table slot + 1, read by translated code; 0 runs on the interpreter. */
export class FunctionIndex {
  /**
   * Ranges that may hold entries, by start and then by identity, with the entry each was last set
   * to: ranges with the same start can differ in length, and a flush must clear the longest; one
   * range can be set again for a new module before the old one is released. Index entries live in
   * reserved pages; untouched ones cost nothing.
   */
  readonly #indexed = new Map<number, Map<FunctionRange, number>>();
  constructor(
    private readonly view: () => DataView,
    private readonly region: () => StateLayout["index"],
    /** Hears of each entry that `set` replaced somewhere, so its module may have no way in left. */
    private readonly replaced: (entry: number) => void = () => {},
  ) {}
  static bytes(span: number): number {
    return HALFWORD_BYTES * span;
  }
  #address(address: number): number {
    const region = this.region();
    return region.base + HALFWORD_BYTES * (address - region.start);
  }
  /** Slot + 1 for a PC inside the executable, or undefined outside it. */
  get(pc: number): number | undefined {
    const region = this.region(),
      address = pc & ~THUMB_BIT;
    if (address < region.start || address >= region.end) return undefined;
    return this.view().getUint32(this.#address(address), true);
  }
  /** Whether a halfword of `range` still holds `entry`. */
  leads(range: FunctionRange, entry: number): boolean {
    const view = this.view();
    for (let at = range.start & ~THUMB_BIT; at < range.end; at += HALFWORD_BYTES)
      if (view.getUint32(this.#address(at), true) === entry) return true;
    return false;
  }
  /** Sends every indexed function back to the interpreter, touching only their entries. */
  clear(): void {
    const ranges = [...this.#indexed.values()].flatMap((listed) => [...listed.keys()]);
    for (const range of ranges) this.set(range, 0);
  }
  /**
   * Sends back to 0 the halfwords of `range` that still hold `entry`, calling `cleared` for each.
   * Ranges can overlap (windows of large functions, code with no listed function), so halfwords
   * another module took since stay as they are, and stay listed under that module's range; so does
   * `range` itself when it was set again for another module.
   */
  release(range: FunctionRange, entry: number, cleared: (address: number) => void): void {
    const view = this.view();
    for (let at = range.start & ~THUMB_BIT; at < range.end; at += HALFWORD_BYTES) {
      const address = this.#address(at);
      if (view.getUint32(address, true) !== entry) continue;
      view.setUint32(address, 0, true);
      cleared(at);
    }
    if (this.#indexed.get(range.start)?.get(range) === entry) this.#forget(range);
  }
  /**
   * Points `range` at `entry`. Where a longer range with the same start still leads to the code that
   * was at the start behind the new end, it goes back to 0: that code is out of date. The longer
   * range stays listed until released, so a flush still reaches what other code left there.
   */
  set(range: FunctionRange, entry: number): void {
    const view = this.view(),
      replaced = this.get(range.start),
      known = this.#indexed.get(range.start)?.keys() ?? [],
      longer = [...known].filter((other) => other.end > range.end);
    let last = entry;
    for (let at = range.start & ~THUMB_BIT; at < range.end; at += HALFWORD_BYTES) {
      const address = this.#address(at),
        old = view.getUint32(address, true);
      if (old === entry) continue;
      view.setUint32(address, entry, true);
      if (old && old !== last) this.replaced(old);
      last = old;
    }
    for (const known of longer)
      for (let at = range.end; at < known.end; at += HALFWORD_BYTES)
        if (this.get(at) === replaced) view.setUint32(this.#address(at), 0, true);
    if (!entry) return this.#forget(range);
    const listed = this.#indexed.get(range.start) ?? new Map<FunctionRange, number>();
    this.#indexed.set(range.start, listed.set(range, entry));
  }
  #forget(range: FunctionRange): void {
    const listed = this.#indexed.get(range.start);
    listed?.delete(range);
    if (listed && !listed.size) this.#indexed.delete(range.start);
  }
}
