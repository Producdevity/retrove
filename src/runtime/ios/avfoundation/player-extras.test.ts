import { expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../abi/scalars";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const TIME_WORDS = 6;
const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));
const NO_TIME = [0, 0, 0, 0, 0, 0];

async function player(x: Harness = setup()) {
  const pointer = Number(await x.callClass("AVPlayer", "playerWithURL:", x.bundleURL()));
  return { x, pointer };
}

test("external playback and caption flags keep their defaults and change through KVO", async () => {
  const { x, pointer } = await player();
  expect(await x.call(pointer, "allowsExternalPlayback")).toBe(1);
  expect(await x.call(pointer, "isClosedCaptionDisplayEnabled")).toBe(0);
  await x.call(pointer, "setAllowsExternalPlayback:", 0);
  await x.call(pointer, "setClosedCaptionDisplayEnabled:", 1);
  expect(await x.call(pointer, "allowsExternalPlayback")).toBe(0);
  expect(await x.call(pointer, "isClosedCaptionDisplayEnabled")).toBe(1);
  expect(x.events).toEqual(
    expect.arrayContaining([
      `will allowsExternalPlayback ${pointer}`,
      `did allowsExternalPlayback ${pointer}`,
      `did closedCaptionDisplayEnabled ${pointer}`,
    ]),
  );
});

test("a flag set to its current value does not notify", async () => {
  const { x, pointer } = await player();
  await x.call(pointer, "setAllowsAirPlayVideo:", 1);
  expect(x.events.filter((event) => event.includes("allowsAirPlayVideo"))).toEqual([]);
});

test("external playback is never active", async () => {
  const { x, pointer } = await player();
  for (const name of ["isExternalPlaybackActive", "isAirPlayVideoActive"])
    expect(await x.call(pointer, name)).toBe(0);
});

test("the external playback gravity defaults to aspect fit and keeps what is set", async () => {
  const { x, pointer } = await player();
  expect(x.text(Number(await x.call(pointer, "externalPlaybackVideoGravity")))).toBe(
    "AVLayerVideoGravityResizeAspect",
  );
  const fill = x.string("AVLayerVideoGravityResize");
  await x.call(pointer, "setExternalPlaybackVideoGravity:", fill);
  expect(await x.call(pointer, "externalPlaybackVideoGravity")).toBe(fill);
});

test("media selection criteria are kept per characteristic", async () => {
  const { x, pointer } = await player();
  const criteria = x.object("AVPlayerMediaSelectionCriteria");
  const audible = x.string("public.audible");
  await x.call(pointer, "setMediaSelectionCriteria:forMediaCharacteristic:", criteria, audible);
  expect(await x.call(pointer, "mediaSelectionCriteriaForMediaCharacteristic:", audible)).toBe(
    criteria,
  );
  expect(
    await x.call(
      pointer,
      "mediaSelectionCriteriaForMediaCharacteristic:",
      x.string("public.visual"),
    ),
  ).toBe(0);
});

test("a preroll on a ready player finishes with yes", async () => {
  const { x, pointer } = await player();
  await x.settle();
  await x.call(pointer, "prerollAtRate:completionHandler:", floatBits(1), 0x600);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x600 + 0x10000, args: [1] }]);
});

const HELD = { width: 640, height: 360, seconds: 10, held: true };

test("a preroll before the item is ready waits for it", async () => {
  const { x, pointer } = await player(setup(HELD));
  await x.call(pointer, "prerollAtRate:completionHandler:", floatBits(1), 0x601);
  await x.settle();
  expect(x.called).toEqual([]);
  x.videos[0]?.release();
  await x.settle();
  expect(x.called).toEqual([{ block: 0x601 + 0x10000, args: [1] }]);
});

test("a cancelled preroll finishes with no", async () => {
  const { x, pointer } = await player(setup(HELD));
  await x.call(pointer, "prerollAtRate:completionHandler:", floatBits(1), 0x602);
  await x.call(pointer, "cancelPendingPrerolls");
  await x.settle();
  expect(x.called).toEqual([{ block: 0x602 + 0x10000, args: [0] }]);
});

test("a preroll on an item that failed finishes with no", async () => {
  const x = setup();
  const missing = x.url({ kind: "bundle", path: "nope.mov" });
  const broken = Number(await x.callClass("AVPlayer", "playerWithURL:", missing));
  await x.settle();
  await x.call(broken, "prerollAtRate:completionHandler:", floatBits(1), 0x603);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x603 + 0x10000, args: [0] }]);
});

test("setRate:time:atHostTime: seeks, then plays at the rate", async () => {
  const { x, pointer } = await player();
  await x.settle();
  await x.call(pointer, "setRate:time:atHostTime:", floatBits(2), ...x.time(4), ...NO_TIME);
  await x.settle();
  expect(time(await x.read(pointer, "currentTime", TIME_WORDS))).toBeCloseTo(4);
  expect(floatFromBits(Number(await x.call(pointer, "rate")))).toBe(2);
});

test("setRate:time:atHostTime: with an invalid time keeps the position", async () => {
  const { x, pointer } = await player();
  await x.settle();
  await x.call(pointer, "seekToTime:", ...x.time(3));
  await x.settle();
  await x.call(pointer, "setRate:time:atHostTime:", floatBits(1), ...NO_TIME, ...NO_TIME);
  expect(time(await x.read(pointer, "currentTime", TIME_WORDS))).toBeCloseTo(3);
  expect(floatFromBits(Number(await x.call(pointer, "rate")))).toBe(1);
});

test("seeking to a date finishes with no because items have no dates", async () => {
  const { x, pointer } = await player();
  await x.call(pointer, "seekToDate:", 0x77);
  await x.call(pointer, "seekToDate:completionHandler:", 0x77, 0x604);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x604 + 0x10000, args: [0] }]);
});
