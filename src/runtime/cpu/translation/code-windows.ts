import type { FunctionRange } from "./translation-types";

const THUMB_BIT = 1;

/** A translation that starts where execution arrived instead of at a listed function's start. */
interface CodeWindow {
  readonly range: FunctionRange;
  readonly entries: readonly number[];
  /** Addresses of the instructions it leaves at. */
  readonly exits: readonly number[];
  /** Function table slot + 1. */
  readonly entry: number;
}
const covers = ({ start, end }: FunctionRange, pc: number): boolean =>
  (start & THUMB_BIT) === (pc & THUMB_BIT) && pc >= start && pc < end;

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
  record(
    range: FunctionRange,
    entries: readonly number[],
    entry: number,
    exits: readonly number[] = [],
  ): void {
    this.#windows.set(range.start, { range, entries, exits, entry });
  }
  /** Whether execution arriving at `pc` continues in a window that can run the instruction there. */
  runs(pc: number): boolean {
    const entry = this.entryAt(pc);
    for (const window of this.#windows.values())
      if (window.entry === entry)
        return window.entries.includes(pc) && !window.exits.includes(pc & ~THUMB_BIT);
    return false;
  }
  /** The windows that gave up the instruction at `pc`, which execution has now reached, in address order. */
  recover(pc: number): FunctionRange[] {
    const ranges = [...this.#windows.values()]
      .filter(
        ({ range, entries, exits, entry }) =>
          covers(range, pc) &&
          exits.includes(pc & ~THUMB_BIT) &&
          !entries.includes(pc) &&
          entries.some((known) => this.entryAt(known) === entry),
      )
      .map(({ range }) => range);
    if (ranges.length) this.#recovered.add(pc);
    return ranges.sort((a, b) => a.start - b.start);
  }
  /** Entries for translating a window over `range`. */
  entriesOf(range: FunctionRange): number[] {
    const recovered = [...this.#recovered].filter((pc) => pc !== range.start && covers(range, pc));
    return [range.start, ...recovered];
  }
  /** Drops what is known about rewritten code. */
  forget(address: number, end: number): void {
    for (const [start, { range }] of this.#windows)
      if ((start & ~THUMB_BIT) < end && range.end > address) this.#windows.delete(start);
    for (const pc of this.#recovered)
      if ((pc & ~THUMB_BIT) < end && pc >= address) this.#recovered.delete(pc);
  }
}
