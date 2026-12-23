import { CodeBudget } from "./code-budget";
import { CodeEventLog } from "./code-events";
import { ForeignPages } from "./foreign-pages";
import { FunctionIndex } from "./function-index";
import { PageBytes, type StateLayout } from "./layout";
import type { LabelAreas } from "./label-areas";
import type { InstalledModule } from "./module-installer";
import { CodeReclaimer, type CodePlace } from "./reclaim";
import type { ReclaimTuning } from "./reclaim-tuning";
import { Refetches } from "./refetches";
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
  readonly events: CodeEventLog;
  readonly #now: () => number;
  readonly #refetches: Refetches;
  readonly #reclaimer: CodeReclaimer | undefined;
  constructor(private readonly parts: CodeSpaceParts) {
    const { view, layout, statistics, reclaim } = parts;
    this.index = new FunctionIndex(view, () => layout().index);
    this.foreign = new ForeignPages(parts.foreign, view);
    this.budget = new CodeBudget(parts.codeBudget);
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
        release: (place) => this.#release(place),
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
  /** Tracks a module for reclaiming; keeps no reference to its translation, which holds its Wasm bytes. */
  track(installed: InstalledModule, places: readonly CodePlace[]): void {
    const { slots, bytes, labels, labelBytes } = installed;
    this.#reclaimer?.add({ slots, places, bytes, labels, labelBytes });
  }
  /** Over the budget with nothing that could drop only part of the code. */
  get mustFlush(): boolean {
    return !this.#reclaimer && this.budget.exceeded;
  }
  reclaim(): void {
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
    this.budget.release();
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
