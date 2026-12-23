import type { Eventually } from "../libc/files/eventually";

/** Work that arrives on a thread's run loop, in the modes it was scheduled for. */
export interface LoopSource {
  /** Delivers what is ready and tells whether there was any. */
  pump(loop: number, mode: string): Eventually<boolean>;
  /** Whether a run of the loop in this mode has something to wait for. */
  waiting(loop: number, mode: string): boolean;
  ready(loop: number, mode: string): boolean;
  pending(): number;
  /** Lets go of what is left for the run loop of a thread that has ended. */
  forget?(loop: number): Promise<void>;
}

/** Delivers one kind of work of a run loop's mode and tells whether there was any. */
export type LoopPump = (loop: number, mode: string) => Eventually<boolean>;

async function pumpRest(
  pumping: Promise<boolean>,
  rest: readonly LoopPump[],
  loop: number,
  mode: string,
): Promise<boolean> {
  let handled = await pumping;
  for (const pump of rest) if (await pump(loop, mode)) handled = true;
  return handled;
}
/** Runs the pumps one after another; true when one of them had something. */
export function pumpAll(
  pumps: readonly LoopPump[],
  loop: number,
  mode: string,
): Eventually<boolean> {
  let handled = false;
  for (let at = 0; at < pumps.length; at++) {
    const pumped = pumps[at]?.(loop, mode);
    if (pumped instanceof Promise) {
      const rest = pumpRest(pumped, pumps.slice(at + 1), loop, mode);
      return handled ? rest.then(() => true) : rest;
    }
    if (pumped) handled = true;
  }
  return handled;
}

export class LoopSources implements LoopSource {
  private readonly sources: LoopSource[] = [];
  private readonly pumps: LoopPump[] = [];

  add(source: LoopSource): void {
    this.sources.push(source);
    this.pumps.push((loop, mode) => source.pump(loop, mode));
  }
  pump(loop: number, mode: string): Eventually<boolean> {
    return pumpAll(this.pumps, loop, mode);
  }
  waiting(loop: number, mode: string): boolean {
    for (const source of this.sources) if (source.waiting(loop, mode)) return true;
    return false;
  }
  ready(loop: number, mode: string): boolean {
    for (const source of this.sources) if (source.ready(loop, mode)) return true;
    return false;
  }
  pending(): number {
    return this.sources.reduce((total, source) => total + source.pending(), 0);
  }
  async forget(loop: number): Promise<void> {
    for (const source of this.sources) await source.forget?.(loop);
  }
}
