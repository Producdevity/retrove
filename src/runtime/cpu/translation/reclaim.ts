import type { CodeBudget } from "./code-budget";
import type { CodeEventLog } from "./code-events";
import type { LabelAreas } from "./label-areas";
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
interface Tracked extends LiveCode {
  /** What each slot held when installed, put back when the code runs again. */
  readonly functions: readonly unknown[];
  armed: boolean;
}
export interface ReclaimParts {
  readonly table: WebAssembly.Table;
  readonly budget: CodeBudget;
  readonly labels: LabelAreas;
  readonly statistics: TierStatistics;
  /** The function an armed slot holds: it leaves translated code at the called PC. */
  readonly trap: () => WebAssembly.ExportValue;
  /** Sends a place back to untranslated code, if it still leads to the slot. */
  readonly release: (place: CodePlace) => void;
  readonly events: CodeEventLog;
  /** Milliseconds since the page started. */
  readonly now: () => number;
}

/** Code is watched again after each quarter of the budget installed; a reclaim keeps three quarters. */
const WATCH_SHARE = 0.25;
const KEEP_SHARE = 0.75;

/**
 * Drops the modules that ran longest ago instead of every module. Watching arms every module:
 * its slots hold a trap, so its first entry since leaves to the runner, which puts it back and
 * moves it to the end of the recency order. Past the budget, modules are dropped from the front
 * of that order. Dropped modules lose their table slots, index entries and label blocks, so the
 * engine can free their code. Callers reclaim only while no translated frame is on the stack, so
 * label blocks are free at once.
 */
export class CodeReclaimer {
  /** Least recently installed or run first. */
  readonly #live = new Set<Tracked>();
  readonly #bySlot = new Map<number, Tracked>();
  /** Bytes installed since modules were last armed. */
  #installed = 0;
  constructor(private readonly parts: ReclaimParts) {}
  add(code: LiveCode): void {
    const { table } = this.parts,
      functions = code.slots.map((slot): unknown => table.get(slot)),
      { slots, places, bytes, labels, labelBytes } = code,
      tracked = { slots, places, bytes, labels, labelBytes, functions, armed: false };
    this.#live.add(tracked);
    for (const slot of code.slots) this.#bySlot.set(slot, tracked);
    this.#installed += code.bytes;
  }
  /** Puts back the module of table slot `entry - 1` if it is armed; returns `entry`. */
  readonly touch = (entry: number): number => {
    const tracked = this.#bySlot.get(entry - 1);
    if (!tracked?.armed) return entry;
    const { now, table, statistics, events } = this.parts,
      started = now();
    tracked.armed = false;
    this.#live.delete(tracked);
    this.#live.add(tracked);
    tracked.slots.forEach((slot, k) => table.set(slot, tracked.functions[k]));
    statistics.rearmedModules++;
    events.restored(started, now());
    return entry;
  };
  /** Past the budget, drops the modules used least recently; arms every quarter budget installed. */
  check(): void {
    const { budget, statistics, now, events } = this.parts;
    if (budget.exceeded) {
      const started = now();
      let slots = 0;
      for (const tracked of [...this.#live]) {
        if (budget.live <= budget.limit * KEEP_SHARE) break;
        this.#drop(tracked);
        slots += tracked.slots.length;
      }
      const ended = now();
      events.once("drop", started, ended, slots);
      statistics.reclaims++;
      statistics.longestReclaimMs = Math.max(statistics.longestReclaimMs, ended - started);
    }
    if (this.#installed >= budget.limit * WATCH_SHARE) this.#arm();
  }
  /** Forgets every module, after a flush dropped them all. */
  clear(): void {
    this.#live.clear();
    this.#bySlot.clear();
    this.#installed = 0;
  }
  #arm(): void {
    const { table, now, events } = this.parts,
      trap = this.parts.trap(),
      started = now();
    let slots = 0;
    this.#installed = 0;
    for (const tracked of this.#live) {
      if (tracked.armed) continue;
      tracked.armed = true;
      for (const slot of tracked.slots) table.set(slot, trap);
      slots += tracked.slots.length;
    }
    events.once("arm", started, now(), slots);
  }
  #drop(tracked: Tracked): void {
    const { table, budget, labels, statistics } = this.parts;
    this.#live.delete(tracked);
    for (const slot of tracked.slots) {
      this.#bySlot.delete(slot);
      table.set(slot, null);
    }
    for (const place of tracked.places) this.parts.release(place);
    budget.remove(tracked.bytes);
    labels.free(tracked.labels, tracked.labelBytes);
    statistics.reclaimedModules++;
  }
}
