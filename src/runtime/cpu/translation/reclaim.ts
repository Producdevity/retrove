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
  /** The round of arming it was last put back in, and when it was last armed. */
  restoredIn: number;
  armedAt: number;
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
  /** Armed modules, in the order they were armed. */
  readonly #armedOrder = new Set<Tracked>();
  readonly #bySlot = new Map<number, Tracked>();
  readonly #events: CodeEventLog;
  readonly #now: () => number;
  /** Bytes installed since the last round of arming started. */
  #installed = 0;
  #rounds = 0;
  #round: Round | undefined;
  #dropping: CodeEpisode | undefined;
  /** Dropping past the budget in checks one after another, logged as one event. */
  #past: CodeEpisode | undefined;
  /** Where dropping below the budget goes on from, and when it may start over after finding too little. */
  #scan: Iterator<Tracked> | undefined;
  #rescanAt = 0;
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
        armedAt: 0,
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
    this.#armedOrder.delete(tracked);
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
    this.#arm(deadline);
    this.#drop(deadline);
    const ended = this.#now(),
      { statistics } = this.parts;
    this.#worked += ended - started;
    statistics.longestReclaimMs = Math.max(statistics.longestReclaimMs, ended - started);
  }
  /** Forgets every module, after a flush dropped them all. */
  clear(): void {
    this.#live.clear();
    this.#armedOrder.clear();
    this.#bySlot.clear();
    this.#installed = 0;
    if (this.#round) this.#events.finish(this.#round.episode);
    this.#round = undefined;
    this.#endPast();
    this.#finishDropping(0);
  }
  /**
   * From `dropAt`, drops in steps down to `keep` the modules idle since they were armed (any, with
   * `idleMs` 0); after a scan that found too few, waits `idleMs` before scanning again. Then, past
   * the budget, drops modules down to it at once, and on to `dropAt` while the frame allows.
   */
  #drop(deadline: number): void {
    const spell = this.#scanIdle(deadline);
    if (this.parts.budget.exceeded) return this.#dropPast(spell, deadline);
    this.#endPast();
  }
  /** Scans for idle modules; returns the spell it worked in, even one it just ended. */
  #scanIdle(deadline: number): CodeEpisode | undefined {
    const { budget, tuning } = this.parts,
      keep = budget.limit * tuning.keep;
    if (!this.#dropping) {
      if (budget.live <= budget.limit * tuning.dropAt || this.#now() < this.#rescanAt) return;
      this.#startDropping();
    }
    const episode = this.#dropping;
    if (!episode) return undefined;
    const started = this.#now(),
      scan = (this.#scan ??= this.#live.values());
    let slots = 0;
    for (;;) {
      if (budget.live <= keep) return this.#finishDropping(0, episode, started, slots);
      if (this.#now() >= deadline) break;
      const next = scan.next();
      if (next.done) return this.#finishDropping(tuning.idleMs, episode, started, slots);
      if (!this.#idle(next.value)) continue;
      this.#dropOne(next.value);
      slots += next.value.slots.length;
    }
    if (slots) this.#events.step(episode, started, this.#now(), slots);
    return episode;
  }
  /**
   * Which modules go past the budget after those left armed for `idleMs`: first those not put back
   * in the last `skipRounds` rounds, then any; each in the order they were used.
   */
  readonly #pastOrder: readonly ((tracked: Tracked) => boolean)[] = [
    (tracked) => tracked.restoredIn < this.#rounds - this.parts.tuning.skipRounds - 1,
    () => true,
  ];
  /**
   * Drops modules in `#pastOrder` down to the budget, then on to `dropAt` while the frame allows; as
   * a step of `spell` if given.
   */
  #dropPast(spell: CodeEpisode | undefined, deadline: number): void {
    const { budget, tuning } = this.parts,
      down = budget.limit * tuning.dropAt,
      started = this.#now(),
      done = () => budget.live <= down || (!budget.exceeded && this.#now() >= deadline);
    let slots = 0;
    const drop = (tracked: Tracked): void => {
      this.#dropOne(tracked);
      slots += tracked.slots.length;
    };
    // Modules armed later are idle for less time: the first that is not idle ends the pass.
    for (const tracked of tuning.idleMs ? this.#armedOrder : this.#live) {
      if (done() || !this.#idle(tracked)) break;
      drop(tracked);
    }
    for (const may of this.#pastOrder)
      for (const tracked of this.#live) {
        if (done()) break;
        if (may(tracked)) drop(tracked);
      }
    if (spell) this.#endPast();
    const episode = spell ?? (this.#past ??= this.#startPast(started));
    this.#events.step(episode, started, this.#now(), slots);
  }
  #startPast(at: number): CodeEpisode {
    this.parts.statistics.reclaims++;
    return this.#events.start("drop", at);
  }
  #endPast(): void {
    if (this.#past) this.#events.finish(this.#past);
    this.#past = undefined;
  }
  #startDropping(): void {
    this.#dropping = this.#events.start("drop", this.#now());
    this.parts.statistics.reclaims++;
    this.#scan = undefined;
  }
  /** Ends the spell of dropping, logging its last step; scans again `wait` ms from now. */
  #finishDropping(
    wait: number,
    episode?: CodeEpisode,
    started = 0,
    slots = 0,
  ): CodeEpisode | undefined {
    if (episode && slots) this.#events.step(episode, started, this.#now(), slots);
    if (this.#dropping) this.#events.finish(this.#dropping);
    this.#dropping = undefined;
    this.#scan = undefined;
    this.#rescanAt = wait ? this.#now() + wait : 0;
    return episode;
  }
  /** Whether a module may be dropped below the budget. */
  #idle(tracked: Tracked): boolean {
    const { idleMs } = this.parts.tuning;
    return !idleMs || (tracked.armed && this.#now() - tracked.armedAt >= idleMs);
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
      tracked.armedAt = started;
      this.#armedOrder.add(tracked);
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
    this.#armedOrder.delete(tracked);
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
