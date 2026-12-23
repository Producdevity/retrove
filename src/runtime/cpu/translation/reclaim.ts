import type { CodeBudget } from "./code-budget";
import type { LabelAreas } from "./label-areas";
import type { CodeEpisode, CodeEventLog } from "./code-events";
import { describeReclaimTuning, type ReclaimTuning } from "./reclaim-tuning";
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
  /** The round of arming it was last put back in. */
  restoredIn: number;
}
export interface ReclaimParts {
  readonly table: WebAssembly.Table;
  readonly budget: CodeBudget;
  readonly labels: LabelAreas;
  readonly statistics: TierStatistics;
  readonly tuning: ReclaimTuning;
  /** The function an armed slot holds: it leaves translated code at the called PC. */
  readonly trap: () => WebAssembly.ExportValue;
  /** Sends a place back to untranslated code, if it still leads to the slot. */
  readonly release: (place: CodePlace) => void;
  readonly events: CodeEventLog;
  /** Milliseconds since the page started. */
  readonly now: () => number;
}
interface Round {
  readonly episode: CodeEpisode;
  /** The live modules when it started, least recently used first, and the next one to arm. */
  readonly modules: readonly Tracked[];
  next: number;
}

/** Arming and dropping take at most `frameMs` in any window this long. */
const FRAME_WINDOW_MS = 16;

/**
 * Drops the modules that ran longest ago instead of every module. A round of arming points the
 * slots of the live modules at a trap, so a module's first entry since leaves to the runner, which
 * puts it back and moves it to the end of the recency order; a module put back in the last rounds
 * is left out and counts as used. Once live code nears the budget, modules are dropped from the front of that order
 * until it is down to the share kept. Both run in steps of a few milliseconds per frame, except
 * that code past the budget is dropped at once. Dropped modules lose their table slots, index
 * entries and label blocks, so the engine can free their code. Callers reclaim only while no
 * translated frame is on the stack, so label blocks are free at once.
 */
export class CodeReclaimer {
  /** Least recently installed or run first. */
  readonly #live = new Set<Tracked>();
  readonly #bySlot = new Map<number, Tracked>();
  readonly #events: CodeEventLog;
  readonly #now: () => number;
  /** Bytes installed since the last round of arming started. */
  #installed = 0;
  #rounds = 0;
  #round: Round | undefined;
  #dropping: CodeEpisode | undefined;
  /** Start of the current frame window and the milliseconds worked in it. */
  #window = -Infinity;
  #worked = 0;
  constructor(private readonly parts: ReclaimParts) {
    this.#events = parts.events;
    this.#now = parts.now;
    parts.statistics.reclaimTuning = describeReclaimTuning(parts.tuning);
  }
  add(code: LiveCode): void {
    const { table } = this.parts,
      functions = code.slots.map((slot): unknown => table.get(slot)),
      { slots, places, bytes, labels, labelBytes } = code,
      tracked = {
        slots,
        places,
        bytes,
        labels,
        labelBytes,
        functions,
        armed: false,
        restoredIn: -Infinity,
      };
    this.#live.add(tracked);
    for (const slot of code.slots) this.#bySlot.set(slot, tracked);
    this.#installed += code.bytes;
  }
  /** Puts back the module of table slot `entry - 1` if it is armed; returns `entry`. */
  readonly touch = (entry: number): number => {
    const tracked = this.#bySlot.get(entry - 1);
    if (!tracked?.armed) return entry;
    const started = this.#now();
    tracked.armed = false;
    tracked.restoredIn = this.#rounds;
    this.#live.delete(tracked);
    this.#live.add(tracked);
    tracked.slots.forEach((slot, k) => this.parts.table.set(slot, tracked.functions[k]));
    this.parts.statistics.rearmedModules++;
    this.#events.restored(started, this.#now());
    return entry;
  };
  /** Drops and arms for as long as this frame allows; code past the budget is dropped at once. */
  check(): void {
    const started = this.#now();
    if (started - this.#window >= FRAME_WINDOW_MS) {
      this.#window = started;
      this.#worked = 0;
    }
    const { frameMs } = this.parts.tuning,
      deadline = frameMs ? started + frameMs - this.#worked : Infinity;
    this.#drop(deadline);
    this.#arm(deadline);
    const ended = this.#now(),
      { statistics } = this.parts;
    this.#worked += ended - started;
    statistics.longestReclaimMs = Math.max(statistics.longestReclaimMs, ended - started);
  }
  /** Forgets every module, after a flush dropped them all. */
  clear(): void {
    this.#live.clear();
    this.#bySlot.clear();
    this.#installed = 0;
    this.#round = undefined;
    if (this.#dropping) this.#events.finish(this.#dropping);
    this.#dropping = undefined;
  }
  #drop(deadline: number): void {
    const { budget, tuning, statistics } = this.parts,
      keep = budget.limit * tuning.keep;
    if (!this.#dropping && budget.live > budget.limit * tuning.dropAt) {
      this.#dropping = this.#events.start("drop", this.#now());
      statistics.reclaims++;
    }
    const episode = this.#dropping;
    if (!episode) return;
    const started = this.#now();
    let slots = 0;
    for (const tracked of this.#live) {
      if (budget.live <= keep || (!budget.exceeded && this.#now() >= deadline)) break;
      this.#dropOne(tracked);
      slots += tracked.slots.length;
    }
    if (slots) this.#events.step(episode, started, this.#now(), slots);
    if (budget.live > keep && this.#live.size) return;
    this.#events.finish(episode);
    this.#dropping = undefined;
  }
  #arm(deadline: number): void {
    const { budget, tuning, table } = this.parts;
    if (!this.#round && this.#installed >= budget.limit * tuning.watch) {
      this.#installed = 0;
      this.#rounds++;
      const episode = this.#events.start("arm", this.#now());
      this.#round = { episode, modules: [...this.#live], next: 0 };
    }
    const round = this.#round;
    if (!round) return;
    const started = this.#now(),
      trap = this.parts.trap(),
      recent = tuning.skipRounds ? this.#rounds - tuning.skipRounds : Infinity;
    let armed = 0,
      visited = 0;
    for (; round.next < round.modules.length && this.#now() < deadline; visited++) {
      const tracked = round.modules[round.next++];
      if (!tracked || tracked.armed || !this.#live.has(tracked)) continue;
      if (tracked.restoredIn >= recent) {
        this.#live.delete(tracked);
        this.#live.add(tracked);
        continue;
      }
      tracked.armed = true;
      for (const slot of tracked.slots) table.set(slot, trap);
      armed += tracked.slots.length;
    }
    if (visited) this.#events.step(round.episode, started, this.#now(), armed);
    if (round.next < round.modules.length) return;
    this.#events.finish(round.episode);
    this.#round = undefined;
  }
  #dropOne(tracked: Tracked): void {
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
