import type { CodeBudget } from "./code-budget";
import type { CodeEpisode, CodeEventLog } from "./code-events";
import type { LiveCode } from "./code-store";
import { describeReclaimTuning, type ReclaimTuning } from "./reclaim-tuning";
import type { TierStatistics } from "./tier-statistics";

interface Tracked {
  readonly code: LiveCode;
  /** What each slot held when installed, put back when the code runs again; empty once dropped. */
  functions: readonly unknown[];
  armed: boolean;
  /** The round of arming it was last put back in, and when it was last armed. */
  restoredIn: number;
  armedAt: number;
}
export interface ReclaimParts {
  readonly table: WebAssembly.Table;
  readonly budget: CodeBudget;
  readonly statistics: TierStatistics;
  readonly tuning: ReclaimTuning;
  /** The function an armed slot holds: it leaves translated code at the called PC. */
  readonly trap: () => WebAssembly.ExportValue;
  /** Drops a module, which the reclaimer hears of through `forget`; false when none can go now. */
  readonly drop: (code: LiveCode) => boolean;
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
 * that code past the budget is dropped at once. Callers reclaim only while no translated frame is
 * on the stack.
 */
export class CodeReclaimer {
  /** Least recently installed or run first. */
  readonly #live = new Set<Tracked>();
  /**
   * The live modules not put back in the last `skipRounds` rounds, in the order of `#live`; found
   * when first needed in a round, since each round makes more modules count as such.
   */
  #notPutBack: Set<Tracked> | undefined;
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
      tracked: Tracked = {
        code,
        functions: code.slots.map((slot): unknown => table.get(slot)),
        armed: false,
        restoredIn: -Infinity,
        armedAt: 0,
      };
    this.#live.add(tracked);
    this.#notPutBack?.add(tracked);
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
    this.#notPutBack?.delete(tracked);
    tracked.code.slots.forEach((slot, k) => this.parts.table.set(slot, tracked.functions[k]));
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
  /** Forgets a dropped module, whose slots may hold other code from now on. */
  forget({ slots: [slot = -1, ...others] }: LiveCode): void {
    const tracked = this.#bySlot.get(slot);
    if (!tracked) return;
    this.#live.delete(tracked);
    this.#notPutBack?.delete(tracked);
    this.#armedOrder.delete(tracked);
    // A round of arming can still list it, which must not keep its code alive.
    tracked.functions = [];
    for (const dropped of [slot, ...others]) this.#bySlot.delete(dropped);
  }
  /** Forgets every module, after a flush dropped them all. */
  clear(): void {
    this.#live.clear();
    this.#notPutBack = undefined;
    this.#armedOrder.clear();
    this.#bySlot.clear();
    this.#installed = 0;
    if (this.#round) this.#events.finish(this.#round.episode);
    this.#round = undefined;
    this.#past = undefined;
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
    this.#past = undefined;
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
      if (!this.#dropOne(next.value)) {
        // The module stays, so the next check starts over instead of going on after it.
        this.#scan = undefined;
        break;
      }
      slots += next.value.code.slots.length;
    }
    if (slots) this.#events.step(episode, started, this.#now(), slots);
    return episode;
  }
  #findNotPutBack(): Set<Tracked> {
    const found = new Set<Tracked>(),
      before = this.#rounds - this.parts.tuning.skipRounds - 1;
    for (const tracked of this.#live) if (tracked.restoredIn < before) found.add(tracked);
    return found;
  }
  /**
   * Drops modules down to the budget, then on to `dropAt` while the frame allows; as a step of
   * `spell` if given. First go those left armed for `idleMs`, then those not put back in the last
   * `skipRounds` rounds, then any; each in the order they were used.
   */
  #dropPast(spell: CodeEpisode | undefined, deadline: number): void {
    const { budget, tuning } = this.parts,
      down = budget.limit * tuning.dropAt,
      started = this.#now(),
      done = () => refused || budget.live <= down || (!budget.exceeded && this.#now() >= deadline);
    let slots = 0,
      refused = false;
    const drop = (tracked: Tracked): void => {
      refused = !this.#dropOne(tracked);
      if (!refused) slots += tracked.code.slots.length;
    };
    // Modules armed later are idle for less time: the first that is not idle ends the pass.
    for (const tracked of tuning.idleMs ? this.#armedOrder : this.#live) {
      if (done() || !this.#idle(tracked)) break;
      drop(tracked);
    }
    if (!done())
      for (const modules of [(this.#notPutBack ??= this.#findNotPutBack()), this.#live])
        for (const tracked of modules) {
          if (done()) break;
          drop(tracked);
        }
    if (refused && !slots) return;
    if (spell) this.#past = undefined;
    const episode = spell ?? (this.#past ??= this.#startPast(started));
    this.#events.step(episode, started, this.#now(), slots);
  }
  #startPast(at: number): CodeEpisode {
    this.parts.statistics.reclaims++;
    const episode = this.#events.start("drop", at);
    // The next check can be long after, and only that tells whether another step follows; what is
    // put back meanwhile follows from this step no longer than from a finished one.
    this.#events.finish(episode);
    return episode;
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
      this.#notPutBack = undefined;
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
      for (const slot of tracked.code.slots) table.set(slot, trap);
      armed += tracked.code.slots.length;
    }
    if (visited) this.#events.step(round.episode, started, this.#now(), armed);
    if (round.next < round.modules.length) return;
    this.#events.finish(round.episode);
    this.#round = undefined;
  }
  #dropOne(tracked: Tracked): boolean {
    const dropped = this.parts.drop(tracked.code);
    if (dropped) this.parts.statistics.reclaimedModules++;
    return dropped;
  }
}
