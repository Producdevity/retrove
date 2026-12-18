import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { MediaFailure } from "./element";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const STATUS = { Unknown: 0, Ready: 1, Failed: 2 };
const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));

async function item(x: Harness = setup()) {
  const pointer = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  return { x, pointer };
}

test("a new item is unknown until its media is ready, then reports through KVO", async () => {
  const { x, pointer } = await item();
  expect(await x.call(pointer, "status")).toBe(STATUS.Unknown);
  await x.settle();
  expect(await x.call(pointer, "status")).toBe(STATUS.Ready);
  expect(x.events).toContain(`will status ${pointer}`);
  expect(x.events.indexOf(`will status ${pointer}`)).toBeLessThan(
    x.events.indexOf(`did status ${pointer}`),
  );
});

test("duration, size and the asset are available once ready", async () => {
  const { x, pointer } = await item();
  await x.settle();
  expect(time(await x.read(pointer, "duration", 6))).toBe(10);
  const [width, height] = await x.read(pointer, "presentationSize", 2);
  expect([floatFromBits(width ?? 0), floatFromBits(height ?? 0)]).toEqual([640, 360]);
  expect(await x.call(pointer, "asset")).not.toBe(0);
});

test("playerItemWithAsset: shares the asset it is given", async () => {
  const x = setup();
  const asset = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL()));
  const pointer = Number(await x.callClass("AVPlayerItem", "playerItemWithAsset:", asset));
  expect(await x.call(pointer, "asset")).toBe(asset);
});

test("seeking moves the current time and reports completion to its handler", async () => {
  const { x, pointer } = await item();
  await x.settle();
  await x.call(pointer, "seekToTime:completionHandler:", ...x.time(4.5), 0x700);
  await x.settle();
  expect(time(await x.read(pointer, "currentTime", 6))).toBeCloseTo(4.5);
  expect(x.called).toEqual([{ block: 0x700 + 0x10000, args: [1] }]);
});

test("a second seek finishes the first as not completed", async () => {
  const { x, pointer } = await item();
  await x.settle();
  await x.call(pointer, "seekToTime:completionHandler:", ...x.time(1), 0x701);
  await x.call(pointer, "seekToTime:completionHandler:", ...x.time(2), 0x702);
  await x.settle();
  expect(x.called.map((entry) => entry.args[0])).toEqual([0, 1]);
});

test("a seek before the media is ready waits and applies once it loads", async () => {
  const { x, pointer } = await item();
  await x.call(pointer, "seekToTime:", ...x.time(3));
  await x.settle();
  expect(time(await x.read(pointer, "currentTime", 6))).toBeCloseTo(3);
});

test("playing to the end posts the end notification with the item", async () => {
  const { x, pointer } = await item();
  await x.settle();
  x.videos[0]?.finish();
  await x.settle();
  expect(x.posted.map((entry) => [entry.name, entry.object])).toContainEqual([
    "AVPlayerItemDidPlayToEndTimeNotification",
    pointer,
  ]);
});

test("an unsupported file fails the item with an error", async () => {
  const x = setup();
  const pointer = Number(
    await x.callClass(
      "AVPlayerItem",
      "playerItemWithURL:",
      x.url({ kind: "remote", href: "x://y" }),
    ),
  );
  await x.settle();
  x.videos.at(-1)?.fail(4);
  await x.settle();
  expect(await x.call(pointer, "status")).toBe(STATUS.Failed);
  const error = x.errors.get(Number(await x.call(pointer, "error")));
  expect(error).toEqual({ code: -11828, domain: "AVFoundationErrorDomain" });
});

test("a missing bundle file fails the item", async () => {
  const x = setup();
  const url = x.url({ kind: "bundle", path: "nope.mov" });
  const pointer = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", url));
  await x.settle();
  expect(await x.call(pointer, "status")).toBe(STATUS.Failed);
});

test("buffering flags follow the element and loadedTimeRanges are CMTimeRange values", async () => {
  const { x, pointer } = await item();
  await x.settle();
  expect(await x.call(pointer, "isPlaybackLikelyToKeepUp")).toBe(1);
  expect(await x.call(pointer, "isPlaybackBufferEmpty")).toBe(0);
  const ranges = x.arrays.get(Number(await x.call(pointer, "loadedTimeRanges"))) ?? [];
  expect(ranges).toHaveLength(1);
  const words = x.values.get(ranges[0] ?? 0) ?? [];
  expect(time(words.slice(6))).toBe(10);
});

test("an item cannot play in reverse or step", async () => {
  const { x, pointer } = await item();
  expect(await x.call(pointer, "canPlayReverse")).toBe(0);
  expect(await x.call(pointer, "canStepForward")).toBe(0);
  expect(await x.call(pointer, "canPlayFastForward")).toBe(1);
});

test("deallocating an item closes its element", async () => {
  const { x, pointer } = await item();
  await x.settle();
  await x.call(pointer, "dealloc");
  expect(x.videos.at(-1)?.disposed).toBe(true);
});

test("a failure carries its AVError code", () => {
  expect(new MediaFailure(-11821, "x").code).toBe(-11821);
});
