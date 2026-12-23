import { expect, test } from "vite-plus/test";
import { BlockRests, REST_LIMIT } from "./block-rests";

function tracked() {
  const rests = new BlockRests(),
    freed: number[] = [];
  let built = 0;
  const take = (pc: number, it = 0x08) =>
    rests.take(pc, it, () => {
      built++;
      return { run: pc, free: () => freed.push(pc) };
    });
  return { rests, freed, take, built: () => built };
}

test("code is kept by address and state, and the least recently used goes first", () => {
  const { freed, take, built } = tracked();
  for (let n = 0; n < REST_LIMIT; n++) take(0x1001 + 2 * n).done();
  take(0x1001).done();
  expect([built(), freed]).toEqual([REST_LIMIT, []]);
  take(0x1001, 0x18).done();
  expect([built(), freed]).toEqual([REST_LIMIT + 1, [0x1003]]);
});

test("written code is dropped, but freed only once it stopped running", () => {
  const { rests, freed, take, built } = tracked();
  const outer = take(0x1001),
    inner = take(0x1001);
  take(0x2001).done();
  rests.forget(0x1010, 0x1020);
  take(0x1001).done();
  expect([built(), freed]).toEqual([2, []]);
  rests.forget(0x100f, 0x1020);
  inner.done();
  expect(freed).toEqual([]);
  outer.done();
  expect(freed).toEqual([0x1001]);
  take(0x1001).done();
  rests.clear();
  expect([built(), freed]).toEqual([3, [0x1001, 0x2001, 0x1001]]);
});
