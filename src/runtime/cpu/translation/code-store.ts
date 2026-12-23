import type { CodeBudget } from "./code-budget";
import type { LabelAreas } from "./label-areas";
import type { ModuleSink } from "./tier-options";
import type { TableSlots } from "./table-slots";
import type { TierStatistics } from "./tier-statistics";
import type { FunctionRange } from "./translation-types";

/** Where one table slot of a module was installed: an executable function or a foreign page. */
export type CodePlace =
  | { readonly slot: number; readonly range: FunctionRange }
  | { readonly slot: number; readonly page: number };

/** A module's installed code, as much as is needed to drop it again. */
export interface LiveCode {
  readonly slots: readonly number[];
  readonly places: readonly CodePlace[];
  readonly bytes: number;
  readonly labels: number;
  readonly labelBytes: number;
}
export interface CodeStoreParts {
  readonly table: WebAssembly.Table;
  readonly slots: TableSlots;
  readonly labels: LabelAreas;
  readonly budget: CodeBudget;
  readonly statistics: TierStatistics;
  /** Other threads with instances of the modules, if any. */
  readonly modules: Pick<ModuleSink, "mayRetire" | "retire" | "released"> | undefined;
  /** Whether translated frames are on this thread's stack. */
  readonly codeOnStack: () => boolean;
  /** Whether the index or the foreign pages still lead to the place's slot. */
  readonly leads: (place: CodePlace) => boolean;
  /** Sends a place back to untranslated code, if it still leads to the slot. */
  readonly release: (place: CodePlace) => void;
  /** Forgets what else is kept for a module before its slots can hold other code. */
  readonly dropped: (code: LiveCode) => void;
}

/**
 * The installed modules. Code is entered only through the index and the foreign pages, or from
 * another function of its own module, so a module they no longer lead to runs nowhere but in frames
 * that entered it before. It is dropped once this thread has none; its slots and label block are
 * handed out again once the other threads gave them up too.
 */
export class CodeStore {
  readonly #bySlot = new Map<number, LiveCode>();
  /** Entries (slot + 1) that a place led to before it was set again. */
  readonly #replaced = new Set<number>();
  readonly #unreachable = new Set<LiveCode>();
  /** Dropped modules, oldest first, that other threads may still run, each with its ticket. */
  readonly #leaving: { readonly code: LiveCode; readonly ticket: number }[] = [];
  constructor(private readonly parts: CodeStoreParts) {}
  add(code: LiveCode): void {
    for (const slot of code.slots) this.#bySlot.set(slot, code);
    if (!code.places.length) this.#unreachable.add(code);
  }
  /** Notes that some place no longer leads to `entry`; `sweep` looks whether any still does. */
  readonly replaced = (entry: number): void => {
    this.#replaced.add(entry);
  };
  /** Drops the modules nothing leads to, and hands out again what other threads gave up. */
  sweep(): void {
    if (!this.#replaced.size && !this.#unreachable.size && !this.#leaving.length) return;
    for (const entry of this.#replaced) {
      const code = this.#bySlot.get(entry - 1);
      if (code && !code.places.some(this.parts.leads)) this.#unreachable.add(code);
    }
    this.#replaced.clear();
    if (this.#unreachable.size && !this.parts.codeOnStack())
      for (const code of this.#unreachable) {
        if (!this.drop(code)) break;
        this.parts.statistics.supersededModules++;
      }
    while (this.#leaving[0] && this.parts.modules?.released(this.#leaving[0].ticket)) {
      const left = this.#leaving.shift();
      if (left) this.#reuse(left.code);
    }
  }
  /**
   * Drops a module, with no translated frame on the stack; false, with nothing changed, when other
   * threads must catch up first.
   */
  drop(code: LiveCode): boolean {
    const { table, modules, budget } = this.parts;
    if (modules && !modules.mayRetire(code.slots.length)) return false;
    // Places go first: a thread that has seen the slots retired must not find a way to them.
    for (const place of code.places) this.parts.release(place);
    const ticket = modules?.retire(code.slots);
    this.#unreachable.delete(code);
    for (const slot of code.slots) {
      this.#bySlot.delete(slot);
      table.set(slot, null);
    }
    this.parts.dropped(code);
    budget.remove(code.bytes);
    if (ticket === undefined) this.#reuse(code);
    else this.#leaving.push({ code, ticket });
    return true;
  }
  #reuse({ slots, labels, labelBytes }: LiveCode): void {
    this.parts.slots.free(slots);
    this.parts.labels.free(labels, labelBytes);
  }
  /** Forgets every module, when a flush drops them all. */
  clear(): void {
    this.#bySlot.clear();
    this.#replaced.clear();
    this.#unreachable.clear();
    this.#leaving.length = 0;
    this.parts.slots.reset();
  }
}
