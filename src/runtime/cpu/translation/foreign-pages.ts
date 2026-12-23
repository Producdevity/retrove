import type { CodeSnapshot } from "./translation-job";
import type { GuestPages } from "./guest-pages";
import { stateLayout, type StateLayout } from "./layout";
import { ForeignProbes } from "./translate";

export const FOREIGN_SLOTS = 1024;
const SLOT_BYTES = 8;
const VALUE_OFFSET = 4;
const TOMBSTONE = 0xffffffff;
/**
 * Open-addressed table of guest page + 1 -> function table slot + 1 for code pages outside the main
 * executable. Translated code probes the same layout, so the probe sequence must match the emitter.
 */
export class ForeignPages {
  static readonly bytes = FOREIGN_SLOTS * SLOT_BYTES;
  readonly #base: number;
  readonly #view: () => DataView;
  /** Hears of each entry that a page no longer leads to, so its module may have no way in left. */
  readonly #replaced: (entry: number) => void;
  constructor(base: number, view: () => DataView, replaced: (entry: number) => void = () => {}) {
    this.#base = base;
    this.#view = view;
    this.#replaced = replaced;
  }
  /** The page's position, or with `insert` the first free one (empty or removed) when it has none. */
  #slot(page: number, insert: boolean): number {
    const view = this.#view();
    let free = -1;
    for (let probe = 0; probe < ForeignProbes; probe++) {
      const slot = (page + 1 + probe) & (FOREIGN_SLOTS - 1),
        key = view.getUint32(this.#base + slot * SLOT_BYTES, true);
      if (key === page + 1) return slot;
      if (insert && free < 0 && (key === 0 || key === TOMBSTONE)) free = slot;
    }
    return free;
  }
  /** Function table slot + 1 for a page, or 0. */
  entry(page: number): number {
    const slot = this.#slot(page, false);
    return slot < 0
      ? 0
      : this.#view().getUint32(this.#base + slot * SLOT_BYTES + VALUE_OFFSET, true);
  }
  /** Returns false when every probe position is taken. */
  set(page: number, tableSlot: number): boolean {
    const slot = this.#slot(page, true);
    if (slot < 0) return false;
    const view = this.#view(),
      old = this.entry(page);
    view.setUint32(this.#base + slot * SLOT_BYTES + VALUE_OFFSET, tableSlot + 1, true);
    view.setUint32(this.#base + slot * SLOT_BYTES, page + 1, true);
    if (old && old !== tableSlot + 1) this.#replaced(old);
    return true;
  }
  /** Drops every page's translation. */
  clear(): void {
    const view = this.#view();
    new Uint8Array(view.buffer, view.byteOffset + this.#base, ForeignPages.bytes).fill(0);
  }
  /** Returns whether the page had a translation. */
  remove(page: number): boolean {
    const slot = this.#slot(page, false);
    if (slot < 0) return false;
    const view = this.#view(),
      old = this.entry(page);
    view.setUint32(this.#base + slot * SLOT_BYTES + VALUE_OFFSET, 0, true);
    view.setUint32(this.#base + slot * SLOT_BYTES, TOMBSTONE, true);
    if (old) this.#replaced(old);
    return true;
  }
}
/** Foreign code pages waiting for translation, with the entries seen on each page. */
export class ForeignQueue {
  readonly #entries = new Map<number, Set<number>>();
  readonly #queued = new Set<number>();
  get size(): number {
    return this.#queued.size;
  }
  /** Queues the page for an entry; false when the entry was already known. */
  note(page: number, pc: number): boolean {
    const entries = this.#entries.get(page) ?? new Set<number>();
    if (entries.has(pc)) return false;
    entries.add(pc);
    this.#entries.set(page, entries);
    this.#queued.add(page);
    return true;
  }
  /** Queued pages with all their entries; empties the queue. */
  take(): [number, number[]][] {
    const pages = [...this.#queued].map((page): [number, number[]] => [
      page,
      [...(this.#entries.get(page) ?? [])],
    ]);
    this.#queued.clear();
    return pages;
  }
  forget(page: number): void {
    this.#entries.delete(page);
  }
  clear(): void {
    this.#entries.clear();
    this.#queued.clear();
  }
}
/** Every entry seen per page, so a page translated again keeps the entries of earlier passes. */
export class PageEntries {
  readonly #pages = new Map<number, Set<number>>();
  constructor(
    /** Copies the guest code bytes of a range, as translation jobs carry them. */
    readonly snapshots: (start: number, end: number) => CodeSnapshot[],
  ) {}
  /** Records `pc` on `page` and returns all of the page's entries. */
  add(page: number, pc: number): number[] {
    const entries = this.#pages.get(page) ?? new Set<number>();
    entries.add(pc);
    this.#pages.set(page, entries);
    return [...entries];
  }
  clear(): void {
    this.#pages.clear();
  }
}
export const tierForeign = ({ arena, region }: GuestPages): number => arena + region.foreign;
/** The layout before an executable is found: its code index is empty. */
export function tierLayout(pages: GuestPages): StateLayout {
  const index = { base: pages.arena + pages.region.index, start: 0, end: 0 },
    foreign = { base: tierForeign(pages), slots: FOREIGN_SLOTS };
  return { ...stateLayout(pages.mainState, pages, index), foreign };
}
