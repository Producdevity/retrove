const Mix = { Step: 0x6d2b79f5, First: 15, Second: 7, Third: 14, Odd: 61 } as const;
const RANGE = 0x1_0000_0000;

/** Deterministic generator (mulberry32): the same seed always gives the same cases. */
export class Random {
  #state: number;
  constructor(seed: number) {
    this.#state = seed >>> 0;
  }
  word(): number {
    this.#state = (this.#state + Mix.Step) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> Mix.First), t | 1);
    t ^= t + Math.imul(t ^ (t >>> Mix.Second), t | Mix.Odd);
    return (t ^ (t >>> Mix.Third)) >>> 0;
  }
  below(limit: number): number {
    return Math.floor((this.word() / RANGE) * limit);
  }
  chance(oneIn: number): boolean {
    return this.below(oneIn) === 0;
  }
  coin(): boolean {
    return (this.word() & 1) === 1;
  }
  pick<Value>(values: readonly Value[]): Value {
    const value = values[this.below(values.length)];
    if (value === undefined) throw new RangeError("Nothing to pick from");
    return value;
  }
}
