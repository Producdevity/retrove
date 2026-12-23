import { expect, test } from "vite-plus/test";
import { LiveBlocks } from "./live-blocks";

const Base = 0x1000_0000,
  Granule = 16;

/** Numbers below `n` from a seed, so a failure can be run again. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % n;
  };
}

test("it answers as a Map does under random use, while it grows and empties", () => {
  for (const [seed, spread, phase] of [
    [1, 300, 700],
    [2, 5000, 9000],
    [3, 100_000, 60_000],
  ] as const) {
    const blocks = new LiveBlocks(),
      model = new Map<number, number>(),
      below = random(seed);
    for (const freeing of [20, 80, 45, 95])
      for (let k = 0; k < phase; k++) {
        const address = Base + Granule * below(spread);
        if (below(100) < freeing) expect(blocks.delete(address)).toBe(model.delete(address));
        else {
          const size = Granule * (1 + below(64));
          blocks.set(address, size);
          model.set(address, size);
        }
        const other = Base + Granule * below(spread);
        if (blocks.get(other) !== model.get(other) || blocks.size !== model.size)
          expect({ seed, k, got: blocks.get(other), size: blocks.size }).toEqual({
            seed,
            k,
            got: model.get(other),
            size: model.size,
          });
      }
    for (const [address, size] of model) expect(blocks.get(address)).toBe(size);
  }
});

test("addresses that hold no block are not found", () => {
  const blocks = new LiveBlocks();
  blocks.set(Base, 32);
  for (const address of [0, -1, 1.5, NaN, Base + 1, Base + 2 ** 32]) {
    expect(blocks.has(address)).toBe(false);
    expect(blocks.delete(address)).toBe(false);
  }
  expect(blocks.size).toBe(1);
  expect(() => blocks.set(0, 16)).toThrow(RangeError);
});
