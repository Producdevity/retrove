export const PointerPhase = {
  Down: "pointerdown",
  Move: "pointermove",
  Up: "pointerup",
  Cancel: "pointercancel",
} as const;
export type PointerPhase = (typeof PointerPhase)[keyof typeof PointerPhase];
export interface PointerSample {
  readonly id: number;
  readonly type: PointerPhase;
  readonly point: readonly [number, number];
  readonly time: number;
}
export const TouchPhase = { Began: 0, Moved: 1, Stationary: 2, Ended: 3, Cancelled: 4 };
export class PointerQueue {
  readonly #pending: PointerSample[] = [];
  #coalesced = 0;
  get coalesced(): number {
    return this.#coalesced;
  }
  get length(): number {
    return this.#pending.length;
  }
  push(sample: PointerSample): void {
    const last = this.#pending.at(-1);
    if (
      sample.type === PointerPhase.Move &&
      last?.type === PointerPhase.Move &&
      sample.id === last.id
    ) {
      this.#pending[this.#pending.length - 1] = sample;
      this.#coalesced++;
    } else this.#pending.push(sample);
  }
  clear(): number {
    const count = this.#pending.length;
    this.#pending.length = 0;
    return count;
  }
  /**
   * Takes one sample of each pointer, up to the first that has a second one. What a handler that
   * runs the main loop leaves queued goes to that run first, so the order stays.
   */
  *takeTurn(): Generator<PointerSample, void> {
    const pointers = new Set<number>();
    for (let next = this.#pending[0]; next && !pointers.has(next.id); next = this.#pending[0]) {
      pointers.add(next.id);
      this.#pending.shift();
      yield next;
    }
  }
}
