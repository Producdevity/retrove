import { expect, test } from "vite-plus/test";
import { FunctionIndex } from "./function-index";

const Start = 0x1000;
const Halfwords = 8;

/** An index over 16 bytes of code, and the entry of each halfword. */
function index() {
  const view = new DataView(new ArrayBuffer(4 * Halfwords)),
    functions = new FunctionIndex(
      () => view,
      () => ({ base: 0, start: Start, end: Start + 2 * Halfwords }),
    );
  return {
    functions,
    entries: () => Array.from({ length: Halfwords }, (_, k) => view.getUint32(4 * k, true)),
  };
}
const range = (from: number, to: number) => ({
  start: (Start + 2 * from) | 1,
  end: Start + 2 * to,
});

test("code behind a shorter range with the same start is no longer entered", () => {
  const { functions, entries } = index();
  functions.set(range(0, 8), 1);
  functions.set(range(3, 5), 2);
  functions.set(range(0, 3), 3);
  expect(entries()).toEqual([3, 3, 3, 2, 2, 0, 0, 0]);
  functions.clear();
  expect(entries()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
});

test("clearing reaches entries behind a shorter range whose start other code had taken", () => {
  const { functions, entries } = index();
  functions.set(range(1, 8), 1);
  functions.set(range(0, 3), 2);
  functions.set(range(1, 4), 3);
  expect(entries()).toEqual([2, 3, 3, 3, 1, 1, 1, 1]);
  functions.clear();
  expect(entries()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
});

test("releasing a module whose range a shorter one replaced counts nothing it no longer holds", () => {
  const { functions, entries } = index(),
    long = range(0, 8),
    short = range(0, 3),
    cleared: number[] = [];
  functions.set(long, 1);
  functions.set(short, 2);
  expect(entries()).toEqual([2, 2, 2, 0, 0, 0, 0, 0]);
  functions.release(long, 1, (address) => cleared.push(address));
  expect(cleared).toEqual([]);
  functions.release(short, 2, (address) => cleared.push(address));
  expect(cleared).toHaveLength(3);
  expect(entries()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
});

test("a range set again for a new module stays listed when the old module is released", () => {
  const { functions, entries } = index(),
    same = range(0, 4);
  functions.set(same, 1);
  functions.set(same, 2);
  functions.release(same, 1, () => {});
  expect(entries()).toEqual([2, 2, 2, 2, 0, 0, 0, 0]);
  functions.clear();
  expect(entries()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
});
