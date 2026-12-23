/** The words of a thread's channel that stop it for the main thread. */
const Word = { Held: 0, Executing: 1, Pc: 2 } as const;
export const PARK_WORDS = 3;

/**
 * Where a worker's guest thread stands still with every register in its state block. The worker
 * marks itself executing before it looks for a hold, and the main thread asks for the hold before
 * it looks at the mark, so one of the two always sees the other.
 */
export class ThreadPark {
  constructor(private readonly words: Int32Array<SharedArrayBuffer>) {}
  /** Where the thread goes on, with the Thumb bit; the main thread may change it while it stands. */
  get pc(): number {
    return Atomics.load(this.words, Word.Pc) >>> 0;
  }
  set pc(address: number) {
    Atomics.store(this.words, Word.Pc, address | 0);
  }
  /** Main side: whether the thread runs no guest code and changes no register. */
  get stopped(): boolean {
    return Atomics.load(this.words, Word.Executing) === 0;
  }
  get held(): boolean {
    return Atomics.load(this.words, Word.Held) !== 0;
  }
  /** Main side: keeps the thread from running once it stops; `RemoteThread` wakes it afterwards. */
  hold(): void {
    Atomics.store(this.words, Word.Held, 1);
  }
  release(): void {
    Atomics.store(this.words, Word.Held, 0);
  }
  /** Worker side: goes on running, or false while the main thread holds the thread. */
  enter(): boolean {
    Atomics.store(this.words, Word.Executing, 1);
    if (!this.held) return true;
    Atomics.store(this.words, Word.Executing, 0);
    return false;
  }
  /** Worker side: stands still at `pc`. */
  leave(pc: number): void {
    this.pc = pc;
    Atomics.store(this.words, Word.Executing, 0);
  }
}
