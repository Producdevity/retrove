import { read32, write32 } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { ThreadCpu } from "../../threads/thread-types";
import { Errno } from "../bsd-errno";
import type { SystemImport } from "../system/types";
import type { Fail } from "./imports";

const MS_PER_SECOND = 1000;
const US_PER_MS = 1000;
const US_PER_SECOND = 1_000_000;
const TIMEVAL_BYTES = 8;
const Argument = { Old: 2 } as const;
/** ITIMER_REAL, and the signals of it, ITIMER_VIRTUAL and ITIMER_PROF. */
const REAL_TIMER = 0;
const SIGNALS: readonly number[] = Object.values({ Alarm: 14, VirtualAlarm: 26, Profile: 27 });

interface Schedule {
  /** When the timer fires next, or Infinity while it is off. */
  readonly due: number;
  readonly interval: number;
}
const OFF: Schedule = { due: Infinity, interval: 0 };

/** setitimer's timers. Processor time passes with real time here, as getrusage reports it. */
export class IntervalTimers {
  readonly #timers: Schedule[] = SIGNALS.map(() => OFF);
  /** When the first of them runs out. */
  #first = Infinity;
  /** Whether any timer ran out. */
  get due(): boolean {
    return this.#first < Infinity && this.#first <= performance.now();
  }
  #set(which: number, schedule: Schedule): void {
    this.#timers[which] = schedule;
    this.#first = Math.min(...this.#timers.map(({ due }) => due));
  }
  /** The signals of timers that ran out; each repeats at its interval. */
  expired(): number[] {
    const now = performance.now(),
      fired: number[] = [];
    this.#timers.forEach(({ due, interval }, which) => {
      if (due > now) return;
      // Times missed while the page was away count as one, like a signal that is already pending.
      const next = now + interval - ((now - due) % interval);
      this.#set(which, interval ? { due: next, interval } : OFF);
      fired.push(SIGNALS[which] ?? 0);
    });
    return fired;
  }
  /** Milliseconds until the timer fires, and those between repetitions. */
  read(which: number): readonly [number, number] {
    const { due, interval } = this.#timers[which] ?? OFF;
    return [due === Infinity ? 0 : Math.max(0, due - performance.now()), interval];
  }
  /** Fires after `delay` and then every `interval` milliseconds; a delay of 0 turns it off. */
  arm(which: number, delay: number, interval: number): void {
    this.#set(which, delay ? { due: performance.now() + delay, interval } : OFF);
  }
  /** alarm, ualarm, setitimer and getitimer. */
  imports(cpu: ThreadCpu, fail: Fail): Record<string, SystemImport> {
    const load = (at: number): number | undefined => {
      const seconds = read32(cpu, at),
        micros = read32(cpu, at + WORD_BYTES);
      return micros < US_PER_SECOND ? seconds * MS_PER_SECOND + micros / US_PER_MS : undefined;
    };
    const store = (at: number, ms: number): void => {
      const micros = Math.ceil(ms * US_PER_MS);
      write32(cpu, at, Math.floor(micros / US_PER_SECOND));
      write32(cpu, at + WORD_BYTES, micros % US_PER_SECOND);
    };
    const save = (which: number, at: number): void => {
      const [left, interval] = this.read(which);
      store(at, interval);
      store(at + TIMEVAL_BYTES, left);
    };
    const known = (a: GuestArguments): boolean => a(0) < SIGNALS.length;
    return {
      _alarm: (a) => {
        const [left] = this.read(REAL_TIMER);
        this.arm(REAL_TIMER, a(0) * MS_PER_SECOND, 0);
        return Math.ceil(left / MS_PER_SECOND);
      },
      _ualarm: (a) => {
        const [left] = this.read(REAL_TIMER);
        this.arm(REAL_TIMER, a(0) / US_PER_MS, a(1) / US_PER_MS);
        return Math.ceil(left * US_PER_MS);
      },
      _getitimer: (a) => {
        if (!known(a)) return fail(Errno.Invalid);
        if (!a(1)) return fail(Errno.BadAddress);
        save(a(0), a(1));
        return 0;
      },
      _setitimer: (a) => {
        if (!known(a)) return fail(Errno.Invalid);
        const interval = a(1) ? load(a(1)) : 0,
          delay = a(1) ? load(a(1) + TIMEVAL_BYTES) : 0;
        if (interval === undefined || delay === undefined) return fail(Errno.Invalid);
        if (a(Argument.Old)) save(a(0), a(Argument.Old));
        if (a(1)) this.arm(a(0), delay, interval);
        return 0;
      },
    };
  }
}
