import { expect, it } from "vite-plus/test";
import { pumpAll } from "../foundation/loop-sources";
import { inOrder, type Pump } from "./in-order";

it("runs pumps one after another and makes a promise only when one has to wait", async () => {
  const seen: string[] = [],
    note =
      (name: string): Pump<number> =>
      (turn) => {
        seen.push(`${name}${turn}`);
        return undefined;
      },
    slow: Pump<number> = async (turn) => {
      seen.push(`slow${turn}`);
      await Promise.resolve();
      seen.push(`done${turn}`);
    };
  expect(inOrder([note("a"), note("b")], 1)).toBeUndefined();
  const turn = inOrder([note("a"), slow, note("b"), slow, note("c")], 2);
  expect(seen).toEqual(["a1", "b1", "a2", "slow2"]);
  await turn;
  expect(seen.slice(4)).toEqual(["done2", "b2", "slow2", "done2", "c2"]);
});

it("tells whether any pump had something, now or later, and runs them all", async () => {
  const ran: number[] = [];
  const pump = (id: number, handled: boolean, waits: boolean) => () => {
    ran.push(id);
    return waits ? Promise.resolve(handled) : handled;
  };
  expect(pumpAll([pump(1, true, false), pump(2, false, false)], 0, "")).toBe(true);
  expect(pumpAll([pump(3, false, false)], 0, "")).toBe(false);
  expect(await pumpAll([pump(4, true, false), pump(5, false, true)], 0, "")).toBe(true);
  expect(await pumpAll([pump(6, false, true), pump(7, true, false)], 0, "")).toBe(true);
  expect(await pumpAll([pump(8, false, true), pump(9, false, true)], 0, "")).toBe(false);
  expect(ran).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
