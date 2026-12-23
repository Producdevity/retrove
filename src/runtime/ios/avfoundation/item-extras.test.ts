import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const TIME_WORDS = 6;
const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));

async function item(x: Harness = setup()) {
  const pointer = Number(await x.callClass("AVPlayerItem", "playerItemWithURL:", x.bundleURL()));
  return { x, pointer };
}

test("playback end times start invalid and keep what apps set", async () => {
  const { x, pointer } = await item();
  expect(time(await x.read(pointer, "forwardPlaybackEndTime", TIME_WORDS))).toBeNaN();
  await x.call(pointer, "setForwardPlaybackEndTime:", ...x.time(3));
  await x.call(pointer, "setReversePlaybackEndTime:", ...x.time(1));
  expect(time(await x.read(pointer, "forwardPlaybackEndTime", TIME_WORDS))).toBeCloseTo(3);
  expect(time(await x.read(pointer, "reversePlaybackEndTime", TIME_WORDS))).toBeCloseTo(1);
});

test("playback stops at the forward end time as if the item had ended", async () => {
  const x = setup();
  const { pointer } = await item(x);
  const player = Number(await x.callClass("AVPlayer", "playerWithPlayerItem:", pointer));
  await x.settle();
  await x.call(pointer, "setForwardPlaybackEndTime:", ...x.time(2));
  await x.call(player, "play");
  await x.settle();
  const video = x.videos[0];
  video?.advance(2.5);
  video?.dispatchEvent(new Event("timeupdate"));
  await x.settle();
  expect(video?.paused).toBe(true);
  expect(x.posted.map((entry) => [entry.name, entry.object])).toContainEqual([
    "AVPlayerItemDidPlayToEndTimeNotification",
    pointer,
  ]);
  expect(await x.call(player, "rate")).toBe(0);
});

test("clearing the end time lets playback continue", async () => {
  const x = setup();
  const { pointer } = await item(x);
  const player = Number(await x.callClass("AVPlayer", "playerWithPlayerItem:", pointer));
  await x.settle();
  await x.call(pointer, "setForwardPlaybackEndTime:", ...x.time(2));
  await x.call(pointer, "setForwardPlaybackEndTime:", 0, 0, 0, 0, 0, 0);
  await x.call(player, "play");
  x.videos[0]?.advance(5);
  x.videos[0]?.dispatchEvent(new Event("timeupdate"));
  await x.settle();
  expect(x.videos[0]?.paused).toBe(false);
});

test("stored properties read back, with the pitch algorithm defaulting to low latency", async () => {
  const { x, pointer } = await item();
  expect(x.text(Number(await x.call(pointer, "audioTimePitchAlgorithm")))).toBe(
    "LowQualityZeroLatency",
  );
  await x.call(pointer, "setAudioTimePitchAlgorithm:", x.string("Spectral"));
  expect(x.text(Number(await x.call(pointer, "audioTimePitchAlgorithm")))).toBe("Spectral");
  const mix = x.object("AVAudioMix");
  expect(await x.call(pointer, "audioMix")).toBe(0);
  await x.call(pointer, "setAudioMix:", mix);
  expect(await x.call(pointer, "audioMix")).toBe(mix);
  await x.call(pointer, "setSeekingWaitsForVideoCompositionRendering:", 1);
  expect(await x.call(pointer, "seekingWaitsForVideoCompositionRendering")).toBe(1);
});

test("outputs are kept until they are removed", async () => {
  const { x, pointer } = await item();
  const output = x.object("AVPlayerItemVideoOutput");
  await x.call(pointer, "addOutput:", output);
  await x.call(pointer, "addOutput:", output);
  expect(x.arrays.get(Number(await x.call(pointer, "outputs")))).toEqual([output]);
  await x.call(pointer, "removeOutput:", output);
  expect(x.arrays.get(Number(await x.call(pointer, "outputs")))).toEqual([]);
  expect(x.released).toContain(output);
});

test("the keys an item was created to load are kept", async () => {
  const x = setup();
  const asset = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL()));
  const keys = x.array([x.string("tracks")]);
  const pointer = Number(
    await x.callClass(
      "AVPlayerItem",
      "playerItemWithAsset:automaticallyLoadedAssetKeys:",
      asset,
      keys,
    ),
  );
  expect(await x.call(pointer, "automaticallyLoadedAssetKeys")).toBe(keys);
  const plain = await item(x);
  expect(x.arrays.get(Number(await x.call(plain.pointer, "automaticallyLoadedAssetKeys")))).toEqual(
    [],
  );
});

test("items list the asset's tracks once they are ready, and apps can disable them", async () => {
  const { x, pointer } = await item();
  expect(x.arrays.get(Number(await x.call(pointer, "tracks")))).toEqual([]);
  await x.settle();
  const list = x.arrays.get(Number(await x.call(pointer, "tracks"))) ?? [];
  expect(list).toHaveLength(2);
  const [video = 0] = list;
  const assetTrack = Number(await x.call(video, "assetTrack"));
  expect(x.text(Number(await x.call(assetTrack, "mediaType")))).toBe("vide");
  expect(floatFromBits(Number(await x.call(video, "currentVideoFrameRate")))).toBeCloseTo(30);
  expect(await x.call(video, "isEnabled")).toBe(1);
  await x.call(video, "setEnabled:", 0);
  expect(await x.call(video, "isEnabled")).toBe(0);
  const again = x.arrays.get(Number(await x.call(pointer, "tracks")));
  expect(again).toEqual(list);
});

test("logs, dates and metadata are absent and date seeks do not move", async () => {
  const { x, pointer } = await item();
  for (const name of [
    "accessLog",
    "errorLog",
    "currentDate",
    "timedMetadata",
    "customVideoCompositor",
  ])
    expect(await x.call(pointer, name)).toBe(0);
  expect(await x.call(pointer, "seekToDate:", 0x77)).toBe(0);
  expect(await x.call(pointer, "seekToDate:completionHandler:", 0x77, 0x500)).toBe(0);
  expect(x.called).toEqual([]);
  expect(await x.call(pointer, "selectedMediaOptionInMediaSelectionGroup:", 0)).toBe(0);
});

test("a copy plays the same asset with the same end time", async () => {
  const { x, pointer } = await item();
  await x.call(pointer, "setForwardPlaybackEndTime:", ...x.time(4));
  const copy = Number(await x.call(pointer, "copyWithZone:", 0));
  expect(copy).not.toBe(pointer);
  expect(await x.call(copy, "asset")).toBe(await x.call(pointer, "asset"));
  expect(time(await x.read(copy, "forwardPlaybackEndTime", TIME_WORDS))).toBeCloseTo(4);
});

test("switching off the picture or the only sound neither stops nor changes the movie", async () => {
  const { x, pointer } = await item(),
    player = Number(await x.callClass("AVPlayer", "playerWithPlayerItem:", pointer)),
    layer = Number(await x.callClass("AVPlayerLayer", "playerLayerWithPlayer:", player));
  await x.settle();
  const [picture = 0, sound = 0] = x.arrays.get(Number(await x.call(pointer, "tracks"))) ?? [],
    video = x.videos[0],
    source = video?.src,
    seen = () => [x.avfoundation.videoForLayer(layer) === video, video?.muted, video?.src];
  await x.call(player, "play");
  await x.call(picture, "setEnabled:", 0);
  await x.settle();
  expect(seen()).toEqual([false, false, source]);
  await x.call(sound, "setEnabled:", 0);
  await x.call(player, "setMuted:", 0);
  await x.settle();
  expect(seen()).toEqual([false, true, source]);
  await x.call(picture, "setEnabled:", 1);
  await x.call(sound, "setEnabled:", 1);
  await x.settle();
  expect(seen()).toEqual([true, false, source]);
  expect(video?.paused).toBe(false);
});
