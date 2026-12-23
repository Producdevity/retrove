import { BlockRests } from "./block-rests";
import { CodeBudget } from "./code-budget";
import { CodeEventLog } from "./code-events";
import { ForeignPages } from "./foreign-pages";
import { FunctionIndex } from "./function-index";
import { PageBytes, type StateLayout } from "./layout";
import type { LabelAreas } from "./label-areas";
import type { InstalledModule } from "./module-installer";
import { CodeStore, type CodePlace, type LiveCode } from "./code-store";
import { CodeReclaimer } from "./reclaim";
import type { ReclaimTuning } from "./reclaim-tuning";
import { Refetches } from "./refetches";
import { TableSlots } from "./table-slots";
import type { ModuleSink } from "./tier-options";
import type { TierStatistics } from "./tier-statistics";
import type { FunctionRange } from "./translation-types";

const WORD_BYTES = 4;
const THUMB_BIT = 1;
export const pageOf = (address: number): number => Math.floor(address / PageBytes);

interface CodeSpaceParts {
  readonly table: WebAssembly.Table;
  readonly view: () => DataView;
  readonly layout: () => StateLayout;
  /** Host address of the foreign code table. */
  readonly foreign: number;
  readonly labels: LabelAreas;
  readonly statistics: TierStatistics;
  readonly codeBudget: number | undefined;
  /** With a trap for armed slots and a tuning, code past the budget is reclaimed instead of flushed. */
  readonly reclaim:
    | { readonly trap: () => WebAssembly.ExportValue; readonly tuning: ReclaimTuning }
    | undefined;
  /** Other threads with instances of the modules, if any. */
  readonly modules?: Pick<ModuleSink, "mayRetire" | "retire" | "released"> | undefined;
  /** Whether translated frames are on the stack; no code is dropped then. */
  readonly codeOnStack?: (() => boolean) | undefined;
  /** Forgets what else is kept for a dropped module before its slots hold other code. */
  readonly dropped?: ((slots: readonly number[]) => void) | undefined;
  /** Milliseconds since the page started. */
  readonly now?: (() => number) | undefined;
}

/** Where translated code is installed (the executable's index and foreign pages) and how much lives. */
export class CodeSpace {
  readonly index: FunctionIndex;
  readonly foreign: ForeignPages;
  /** Executable functions with code installed. */
  readonly translated = new Set<number>();
  readonly budget: CodeBudget;
  readonly rests = new BlockRests();
  /** Function table slots for new modules. */
  readonly slots: TableSlots;
  readonly events: CodeEventLog;
  readonly #now: () => number;
  readonly #refetches: Refetches;
  readonly #reclaimer: CodeReclaimer | undefined;
  readonly #store: CodeStore;
  constructor(private readonly parts: CodeSpaceParts) {
    const { view, layout, statistics, reclaim } = parts;
    const replaced = (entry: number): void => this.#store.replaced(entry);
    this.index = new FunctionIndex(view, () => layout().index, replaced);
    this.foreign = new ForeignPages(parts.foreign, view, replaced);
    this.budget = new CodeBudget(parts.codeBudget);
    this.slots = new TableSlots(parts.table);
    this.#store = this.#createStore();
    this.#refetches = new Refetches(statistics);
    this.events = new CodeEventLog(statistics.codeEvents);
    this.#now = parts.now ?? (() => performance.now());
    this.#reclaimer =
      reclaim &&
      new CodeReclaimer({
        ...parts,
        ...reclaim,
        budget: this.budget,
        events: this.events,
        now: this.#now,
        drop: (code) => this.#store.drop(code),
      });
  }
  #createStore(): CodeStore {
    const { table, labels, statistics, modules, codeOnStack, dropped } = this.parts,
      { slots, budget } = this;
    return new CodeStore({
      ...{ table, slots, labels, budget, statistics, modules },
      codeOnStack: codeOnStack ?? (() => false),
      leads: (place) =>
        "page" in place
          ? this.foreign.entry(place.page) === place.slot + 1
          : this.index.leads(place.range, place.slot + 1),
      release: (place) => this.#release(place),
      dropped: (code) => {
        this.#reclaimer?.forget(code);
        dropped?.(code.slots);
      },
    });
  }
  /** Function table slot + 1 for a guest PC, 0 when not translated. */
  entry(pc: number): number {
    const inside = this.index.get(pc);
    if (inside !== undefined) return inside;
    if (pc & (WORD_BYTES - 1)) return 0;
    return this.foreign.entry(pageOf(pc));
  }
  /** `entry` for code about to run: an armed module is put back first. */
  touch(entry: number): number {
    return this.#reclaimer ? this.#reclaimer.touch(entry) : entry;
  }
  /** Points the index at `slot` for `range`; `milliseconds` it took, if it was translated again. */
  placeFunction(range: FunctionRange, slot: number, milliseconds = 0): void {
    this.index.set(range, slot + 1);
    this.translated.add(range.start);
    if (this.#refetches.installed(range.start, milliseconds))
      this.events.refetched(this.#now(), milliseconds);
  }
  /** Installs a module translated for a foreign page; false when its table had no room. */
  placePage(page: number, installed: InstalledModule): boolean {
    const slot = installed.slots.length === 1 ? installed.slots[0] : undefined,
      placed = slot !== undefined && this.foreign.set(page, slot);
    if (placed) this.parts.statistics.foreignPages++;
    this.track(installed, placed ? [{ slot, page }] : []);
    return placed;
  }
  /** Installs a batch's functions that `keep` accepts; returns their starts. */
  placeBatch(installed: InstalledModule, keep: (start: number) => boolean): number[] {
    const places: CodePlace[] = [];
    installed.translation.functions.forEach((range, offset) => {
      const slot = installed.slots[offset];
      if (slot === undefined || !keep(range.start)) return;
      this.placeFunction(range, slot);
      places.push({ slot, range });
    });
    this.track(installed, places);
    return places.map((place) => ("range" in place ? place.range.start : place.page));
  }
  /**
   * Tracks an installed module until nothing leads to it or it is reclaimed; keeps no reference to
   * its translation, which holds its Wasm bytes.
   */
  track(installed: InstalledModule, places: readonly CodePlace[]): void {
    const { slots, bytes, labels, labelBytes } = installed;
    const code: LiveCode = { slots, places, bytes, labels, labelBytes };
    this.#store.add(code);
    this.#reclaimer?.add(code);
    this.sweep();
  }
  /** Drops the modules that newer code replaced or a write to the guest's code made stale. */
  sweep(): void {
    this.#store.sweep();
  }
  /** Over the budget with nothing that could drop only part of the code. */
  get mustFlush(): boolean {
    return !this.#reclaimer && this.budget.exceeded;
  }
  reclaim(): void {
    this.sweep();
    this.#reclaimer?.check();
  }
  /** Sends every place back to untranslated code and logs a flush; the caller drops the modules. */
  clear(): void {
    const started = this.#now();
    this.index.clear();
    this.#refetches.dropped(this.translated);
    this.translated.clear();
    this.foreign.clear();
    const { table } = this.parts;
    let emptied = 0;
    for (let slot = 0; slot < table.length; slot++) {
      if (table.get(slot) !== null) emptied++;
      table.set(slot, null);
    }
    this.rests.clear();
    this.budget.release();
    this.#store.clear();
    this.#reclaimer?.clear();
    this.events.once("flush", started, this.#now(), emptied);
  }
  #release(place: CodePlace): void {
    if ("page" in place) {
      if (this.foreign.entry(place.page) === place.slot + 1) this.foreign.remove(place.page);
      return;
    }
    this.index.release(place.range, place.slot + 1, (address) => {
      for (const start of [address, address | THUMB_BIT])
        if (this.translated.delete(start)) this.#refetches.dropped([start]);
    });
  }
}
