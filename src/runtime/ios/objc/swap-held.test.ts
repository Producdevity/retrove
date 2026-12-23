import { expect, test } from "vite-plus/test";
import { swapEntry, swapHeld } from "./swap-held";

const released = () => {
  const pointers: number[] = [];
  return { pointers, release: async (pointer: number) => void pointers.push(pointer) };
};

test("the slot has the new value before the old one is released", async () => {
  const slots = { name: 1 },
    { pointers, release } = released();
  const swaps = [swapHeld(slots, "name", 2, release), swapHeld(slots, "name", 0, release)];
  expect(slots.name).toBe(0);
  await Promise.all(swaps);
  await swapHeld(slots, "name", 3, release);
  expect(pointers).toEqual([1, 2]);
  expect(slots.name).toBe(3);
});
test("a map has no entry for nil", async () => {
  const entries = new Map<string, number>(),
    { pointers, release } = released();
  await swapEntry(entries, "a", 1, release);
  await swapEntry(entries, "a", 2, release);
  await swapEntry(entries, "a", 0, release);
  expect(pointers).toEqual([1, 2]);
  expect(entries.size).toBe(0);
});
