/** So many identical faults in a row end the run: a handler may need a few before it repairs what is wrong. */
export const FAULT_RETRIES = 100;

/** A fault a handler was started for, with the registers it happened in. */
export interface FaultAttempt {
  readonly pc: number;
  readonly address: number;
  readonly registers: Uint32Array;
  /** Identical faults right before this one. */
  readonly repeats: number;
}

/**
 * Finds handlers that return to a fault without having repaired anything. iOS runs such a handler
 * forever; here the fault is reported instead.
 */
export class FaultRetries {
  /** By thread, the fault it goes back to, until it calls the system. */
  readonly #returned = new Map<number, FaultAttempt>();
  /** Threads in the host function they went back to. */
  readonly #retried = new Set<number>();
  /** Whether any thread went back to a fault. */
  get any(): boolean {
    return this.#returned.size > 0;
  }
  /** The thread's next fault, or undefined after too many that nothing came between. */
  next(
    thread: number,
    pc: number,
    address: number,
    registers: Uint32Array,
  ): FaultAttempt | undefined {
    const last = this.#returned.get(thread);
    this.forget(thread);
    const same =
      last?.pc === pc &&
      last.address === address &&
      last.registers.every((value, n) => value === registers[n]);
    const repeats = same ? last.repeats + 1 : 0;
    return repeats < FAULT_RETRIES ? { pc, address, registers, repeats } : undefined;
  }
  /** The handler returned, and the thread goes on at `pc`. */
  returned(thread: number, attempt: FaultAttempt, pc: number): void {
    if (pc === attempt.pc) this.#returned.set(thread, attempt);
  }
  /** The thread calls the host function at `gate`: a retry if that one faulted and it went back there. */
  called(thread: number, gate: number): void {
    if (this.#returned.get(thread)?.pc === gate && !this.#retried.has(thread))
      this.#retried.add(thread);
    else this.forget(thread);
  }
  forget(thread: number): void {
    this.#returned.delete(thread);
    this.#retried.delete(thread);
  }
}
