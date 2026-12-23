import type { FunctionRange, TranslatedFunction } from "./translation-types";

const THUMB_BIT = 1;
const HALFWORD_BYTES = 2;
/** The entry of a window whose code was dropped: its slot may hold other code now. */
const DROPPED = -1;
/**
 * Exits after which a window translates again although another window runs the instructions it leaves at. An exit
 * costs microseconds and a translation milliseconds, and by then more of what the window lacks is known.
 */
export const PATIENCE = 16;

/** A translation that starts where execution arrived instead of at a listed function's start. */
interface CodeWindow {
  readonly range: FunctionRange;
  /** Instructions it was told run, and those of them it can run: decoding cannot keep two that overlap. */
  readonly known: readonly number[];
  readonly runs: readonly number[];
  /** Function table slot + 1, or `DROPPED`. */
  entry: number;
  /** Times execution left at an instruction the window gave up. */
  exits: number;
}
const covers = ({ start, end }: FunctionRange, pc: number): boolean =>
  (start & THUMB_BIT) === (pc & THUMB_BIT) && pc >= start && pc < end;
/** Whether execution can enter `translated` at `pc` and get past the instruction there. */
function enters({ start, labels, exits }: TranslatedFunction, pc: number): boolean {
  const slot = (pc - start) / HALFWORD_BYTES;
  return (labels[slot] ?? -1) >= 0 && !exits.includes(pc & ~THUMB_BIT);
}

/**
 * The live windows. Literal data decoded as code can make a window give up an instruction that does run, and it
 * then leaves there on every pass. Translating only the code from that instruction on would not help a loop that
 * returns into the window, so the window itself translates again, knowing that the instruction runs.
 */
export class CodeWindows {
  readonly #windows = new Map<number, CodeWindow>();
  /** Instructions that ran after a window had given them up; every later window that covers one keeps it. */
  readonly #recovered = new Set<number>();
  /** `entryAt` returns the function table slot + 1 where execution continues at a PC. */
  constructor(private readonly entryAt: (pc: number) => number) {}
  /**
   * Adds the window `translated` over `range`; returns the part of the range where execution arrives in it. That
   * ends at the next live window, so windows never replace each other in turn.
   */
  record(
    range: FunctionRange,
    known: readonly number[],
    entry: number,
    translated: TranslatedFunction | undefined,
  ): FunctionRange {
    const runs = known.filter((pc) => translated && enters(translated, pc));
    this.#windows.set(range.start, { range, known, runs, entry, exits: 0 });
    let end = range.end;
    for (const window of this.#windows.values()) {
      const { start } = window.range;
      if (start > (range.start | THUMB_BIT) && start < end && this.#live(window))
        end = start & ~THUMB_BIT;
    }
    return { start: range.start, end };
  }
  #live({ range, entry }: CodeWindow): boolean {
    return this.entryAt(range.start) === entry;
  }
  /** Whether the code at `start` is a window's, and not a whole function's that replaced it. */
  has(start: number): boolean {
    const window = this.#windows.get(start);
    return !!window && this.#live(window);
  }
  /** Whether execution arriving at `pc` continues in a window that can run the instruction there. */
  runs(pc: number): boolean {
    const entry = this.entryAt(pc);
    for (const window of this.#windows.values())
      if (window.entry === entry) return window.runs.includes(pc);
    return false;
  }
  /**
   * Notes that the instruction at `pc` runs, which the window from `start` gave up. Returns the window's range when
   * it should translate again: it did not know the instruction, and execution at `pc` arrives in it or it has left
   * often.
   */
  recover(pc: number, start: number): FunctionRange | undefined {
    const window = this.#windows.get(start);
    if (!window || !covers(window.range, pc)) return undefined;
    this.#recovered.add(pc);
    window.exits++;
    if (!this.#live(window) || window.known.includes(pc)) return undefined;
    return this.entryAt(pc) === window.entry || window.exits >= PATIENCE ? window.range : undefined;
  }
  /**
   * What is known to run when translating a window over `range`: its start, then what other windows gave up. Only
   * the start when a window from there could not run it.
   */
  entriesOf(range: FunctionRange): number[] {
    const last = this.#windows.get(range.start);
    if (last && !last.runs.includes(range.start)) return [range.start];
    const recovered = [...this.#recovered].filter((pc) => pc !== range.start && covers(range, pc));
    return [range.start, ...recovered];
  }
  /** Notes that the code in `slots`, or in all, was dropped. */
  dropped(slots?: readonly number[]): void {
    for (const window of this.#windows.values())
      if (!slots || slots.includes(window.entry - 1)) window.entry = DROPPED;
  }
  /** Drops what is known about rewritten code. */
  forget(address: number, end: number): void {
    for (const [start, { range }] of this.#windows)
      if ((start & ~THUMB_BIT) < end && range.end > address) this.#windows.delete(start);
    for (const pc of this.#recovered)
      if ((pc & ~THUMB_BIT) < end && pc >= address) this.#recovered.delete(pc);
  }
}
