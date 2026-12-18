import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const ACTION_ADVANCE = 0;

async function queue(count = 2) {
  const x: Harness = setup();
  const items: number[] = [];
  for (let index = 0; index < count; index++)
    items.push(Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL())));
  const player = Number(
    await x.callClass("AVQueuePlayer", "queuePlayerWithItems:", x.array(items)),
  );
  const list = async () => x.arrays.get(Number(await x.call(player, "items"))) ?? [];
  return { x, items, player, list };
}

test("a queue player holds its items in order and advances by default", async () => {
  const { x, items, player, list } = await queue(3);
  expect(await list()).toEqual(items);
  expect(await x.call(player, "currentItem")).toBe(items[0]);
  expect(await x.call(player, "actionAtItemEnd")).toBe(ACTION_ADVANCE);
});

test("advanceToNextItem moves on and keeps playing", async () => {
  const { x, items, player, list } = await queue();
  await x.settle();
  await x.call(player, "play");
  await x.settle();
  await x.call(player, "advanceToNextItem");
  await x.settle();
  expect(await list()).toEqual([items[1]]);
  expect(await x.call(player, "currentItem")).toBe(items[1]);
  expect(x.videos[1]?.paused).toBe(false);
  expect(floatFromBits(Number(await x.call(player, "rate")))).toBe(1);
});

test("an item that finishes advances the queue and keeps the rate", async () => {
  const { x, items, player } = await queue();
  await x.settle();
  await x.call(player, "play");
  await x.settle();
  x.videos[0]?.finish();
  await x.settle();
  expect(await x.call(player, "currentItem")).toBe(items[1]);
  expect(floatFromBits(Number(await x.call(player, "rate")))).toBe(1);
});

test("finishing the last item empties the queue and stops", async () => {
  const { x, player, list } = await queue(1);
  await x.settle();
  await x.call(player, "play");
  await x.settle();
  x.videos[0]?.finish();
  await x.settle();
  expect(await list()).toEqual([]);
  expect(floatFromBits(Number(await x.call(player, "rate")))).toBe(0);
});

test("insertItem:afterItem: places an item and refuses duplicates", async () => {
  const { x, items, player, list } = await queue();
  const extra = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  expect(await x.call(player, "canInsertItem:afterItem:", extra, items[0] ?? 0)).toBe(1);
  expect(await x.call(player, "insertItem:afterItem:", extra, items[0] ?? 0)).toBe(1);
  expect(await list()).toEqual([items[0], extra, items[1]]);
  expect(await x.call(player, "insertItem:afterItem:", extra, 0)).toBe(0);
  expect(await x.call(player, "canInsertItem:afterItem:", extra, 0xdead)).toBe(0);
});

test("a nil afterItem appends", async () => {
  const { x, items, player, list } = await queue();
  const extra = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  await x.call(player, "insertItem:afterItem:", extra, 0);
  expect(await list()).toEqual([...items, extra]);
});

test("removeItem: and removeAllItems: release what they drop", async () => {
  const { x, items, player, list } = await queue(3);
  await x.call(player, "removeItem:", items[1] ?? 0);
  expect(await list()).toEqual([items[0], items[2]]);
  expect(x.released).toContain(items[1]);
  await x.call(player, "removeAllItems");
  expect(await list()).toEqual([]);
  expect(await x.call(player, "currentItem")).toBe(0);
});

test("removing the current item advances", async () => {
  const { x, items, player } = await queue();
  await x.call(player, "removeItem:", items[0] ?? 0);
  expect(await x.call(player, "currentItem")).toBe(items[1]);
});
