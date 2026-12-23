import { guestRange } from "./guest-mappings";
import type { TrapRange } from "../worker/protocol";

/** Receives the CPU object the runtime holds (the facade), and the trapped address. */
export type TrapHandler = (cpu: unknown, address: number) => void;
interface Trap extends TrapRange {
  readonly fn: TrapHandler;
}

/** Guest addresses whose code is the host's. */
export class Traps {
  readonly #traps: Trap[] = [];
  /** Traps `first` to `last`; the result ends that. */
  add(first: number, last: number, fn: TrapHandler): () => void {
    guestRange(first, 0);
    guestRange(last, 0);
    if (first > last) throw new TypeError("Invalid trap range or callback");
    const record = { first, last, fn };
    this.#traps.push(record);
    return () => {
      const at = this.#traps.indexOf(record);
      if (at >= 0) this.#traps.splice(at, 1);
    };
  }
  at(pc: number): Trap | undefined {
    const address = pc & ~1;
    return this.#traps.find((trap) => address >= trap.first && address <= trap.last);
  }
  get ranges(): readonly TrapRange[] {
    return this.#traps.map(({ first, last }) => ({ first, last }));
  }
}
