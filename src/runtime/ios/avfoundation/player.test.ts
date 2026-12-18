import { expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../abi/scalars";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const STATUS = { Unknown: 0, Ready: 1, Failed: 2 };
const ACTION = { Advance: 0, Pause: 1, None: 2 };
const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));

async function player(x: Harness = setup()) {
  const pointer = Number(await x.callClass("AVPlayer", "playerWithURL:", x.bundleURL()));
  return { x, pointer, video: () => x.videos[0] };
}
const rate = async (x: Harness, pointer: number) =>
  floatFromBits(Number(await x.call(pointer, "rate")));

test("a player made from a URL has a current item and becomes ready with it", async () => {
  const { x, pointer } = await player();
  expect(await x.call(pointer, "status")).toBe(STATUS.Unknown);
  expect(await x.call(pointer, "currentItem")).not.toBe(0);
  await x.settle();
  expect(await x.call(pointer, "status")).toBe(STATUS.Ready);
  expect(x.events).toContain(`did status ${pointer}`);
});

test("play and pause change the rate through KVO and drive the element", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "play");
  await x.settle();
  expect(await rate(x, pointer)).toBe(1);
  expect(video()?.paused).toBe(false);
  expect(x.events.filter((event) => event.includes(`rate ${pointer}`))).toEqual([
    `will rate ${pointer}`,
    `did rate ${pointer}`,
  ]);
  await x.call(pointer, "pause");
  await x.settle();
  expect(await rate(x, pointer)).toBe(0);
  expect(video()?.paused).toBe(true);
});

test("a play before the item loads starts as soon as the media opens", async () => {
  const { x, pointer, video } = await player();
  await x.call(pointer, "play");
  expect(await rate(x, pointer)).toBe(1);
  await x.settle();
  expect(video()?.paused).toBe(false);
});

test("setRate: sets the playback speed and rejects reverse playback as paused", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "setRate:", floatBits(2));
  expect(await rate(x, pointer)).toBe(2);
  expect(video()?.playbackRate).toBe(2);
  await x.call(pointer, "setRate:", floatBits(-1));
  expect(await rate(x, pointer)).toBe(0);
});

test("reaching the end pauses by default and the rate drops to zero", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  expect(await x.call(pointer, "actionAtItemEnd")).toBe(ACTION.Pause);
  await x.call(pointer, "play");
  await x.settle();
  video()?.finish();
  await x.settle();
  expect(await rate(x, pointer)).toBe(0);
  expect(x.posted.map((entry) => entry.name)).toContain("AVPlayerItemDidPlayToEndTimeNotification");
});

test("with the None action the rate stays after the item ends", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "setActionAtItemEnd:", ACTION.None);
  await x.call(pointer, "play");
  await x.settle();
  video()?.finish();
  await x.settle();
  expect(await rate(x, pointer)).toBe(1);
});

test("playing again at the end of the item does not start it", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "play");
  await x.settle();
  video()?.finish();
  await x.settle();
  await x.call(pointer, "play");
  expect(await rate(x, pointer)).toBe(0);
});

test("seeking to zero at the end allows playing again", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "play");
  await x.settle();
  video()?.finish();
  await x.settle();
  await x.call(pointer, "seekToTime:completionHandler:", ...x.time(0), 0x800);
  await x.settle();
  await x.call(pointer, "play");
  expect(await rate(x, pointer)).toBe(1);
  expect(x.called.at(-1)).toEqual({ block: 0x800 + 0x10000, args: [1] });
});

test("currentTime follows the element and seeks apply to the current item", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  await x.call(pointer, "seekToTime:", ...x.time(6));
  await x.settle();
  expect(video()?.currentTime).toBe(6);
  expect(time(await x.read(pointer, "currentTime", 6))).toBe(6);
});

test("volume is clamped and muting reaches the element", async () => {
  const { x, pointer, video } = await player();
  await x.call(pointer, "setVolume:", floatBits(3));
  expect(floatFromBits(Number(await x.call(pointer, "volume")))).toBe(1);
  await x.call(pointer, "setVolume:", floatBits(0.25));
  expect(video()?.volume).toBeCloseTo(0.25);
  await x.call(pointer, "setMuted:", 1);
  expect(await x.call(pointer, "isMuted")).toBe(1);
  expect(video()?.muted).toBe(true);
});

test("replacing the current item changes currentItem through KVO and releases the old one", async () => {
  const { x, pointer } = await player();
  const first = Number(await x.call(pointer, "currentItem"));
  const next = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  await x.call(pointer, "replaceCurrentItemWithPlayerItem:", next);
  expect(await x.call(pointer, "currentItem")).toBe(next);
  expect(x.events).toEqual(expect.arrayContaining([`will currentItem ${pointer}`]));
  expect(x.released).toContain(first);
});

test("playback continues on the replacement item", async () => {
  const { x, pointer } = await player();
  await x.settle();
  await x.call(pointer, "play");
  const next = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  await x.call(pointer, "replaceCurrentItemWithPlayerItem:", next);
  await x.settle();
  expect(x.videos[1]?.paused).toBe(false);
});

test("a failing item fails the player with its error", async () => {
  const { x, pointer, video } = await player();
  await x.settle();
  video()?.fail(3);
  await x.settle();
  expect(await x.call(pointer, "status")).toBe(STATUS.Failed);
  expect(x.errors.get(Number(await x.call(pointer, "error")))?.code).toBe(-11821);
});

test("a player with no item is ready and plays nothing", async () => {
  const x = setup();
  const pointer = Number(await x.callClass("AVPlayer", "playerWithPlayerItem:", 0));
  expect(await x.call(pointer, "currentItem")).toBe(0);
  expect(await x.call(pointer, "status")).toBe(STATUS.Ready);
  await x.call(pointer, "play");
  expect(time(await x.read(pointer, "currentTime", 6))).toBe(0);
});
