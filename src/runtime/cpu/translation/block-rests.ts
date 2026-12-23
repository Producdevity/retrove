import type { LoneModule } from "./module-installer";

/** Modules kept for the ends of IT blocks, of about 1.4 KB each. */
export const REST_LIMIT = 64;
/** An IT block has at most four instructions of at most four bytes. */
const BLOCK_BYTES = 16;
const STATE_BITS = 8;

interface Rest {
  readonly start: number;
  readonly module: LoneModule;
  /** Runs of it on the stack; a host call at the end of a block can fault in the same one again. */
  running: number;
  dropped: boolean;
}

/**
 * Code for the ends of IT blocks that faults stopped in, by address and IT state. A handler that
 * returns there tends to do so again, and browsers free compiled modules late.
 */
export class BlockRests {
  /** Least recently used first. */
  readonly #rests = new Map<number, Rest>();
  /** The code from `pc` in state `it`, made with `build` if there is none; `done` ends the run. */
  take(
    pc: number,
    it: number,
    build: () => LoneModule,
  ): { readonly run: unknown; readonly done: () => void } {
    const key = pc * (1 << STATE_BITS) + it,
      rest = this.#rests.get(key) ?? {
        start: pc & ~1,
        module: build(),
        running: 0,
        dropped: false,
      };
    this.#rests.delete(key);
    this.#rests.set(key, rest);
    rest.running++;
    if (this.#rests.size > REST_LIMIT)
      for (const oldest of this.#rests.keys()) {
        this.#drop(oldest);
        break;
      }
    return {
      run: rest.module.run,
      done: () => {
        if (!--rest.running && rest.dropped) rest.module.free();
      },
    };
  }
  /** Drops what was translated from the guest's bytes between two addresses. */
  forget(start: number, end: number): void {
    for (const [key, rest] of this.#rests)
      if (rest.start < end && rest.start + BLOCK_BYTES > start) this.#drop(key);
  }
  clear(): void {
    for (const key of this.#rests.keys()) this.#drop(key);
  }
  #drop(key: number): void {
    const rest = this.#rests.get(key);
    if (!rest) return;
    this.#rests.delete(key);
    rest.dropped = true;
    if (!rest.running) rest.module.free();
  }
}
