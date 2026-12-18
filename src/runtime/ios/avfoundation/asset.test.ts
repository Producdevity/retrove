import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { timeSeconds, readTime } from "./time";
import { setup } from "./test-host";
import { MediaType } from "./constants";

const KEY_STATUS = { Loading: 1, Loaded: 2, Failed: 3 };

async function asset(x = setup()) {
  const url = x.bundleURL();
  const pointer = Number(await x.callClass("AVURLAsset", "URLAssetWithURL:options:", url, 0));
  return { x, pointer, url };
}

const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));

test("an asset keeps its URL and is autoreleased by the factory", async () => {
  const { x, pointer, url } = await asset();
  expect(await x.call(pointer, "URL")).toBe(url);
  expect(x.autoreleased).toContain(pointer);
});

test("duration is the container's media length once the metadata loads", async () => {
  const { x, pointer } = await asset();
  expect(time(await x.read(pointer, "duration", 6))).toBeCloseTo(10);
});

test("tracks come from the container with type, size, frame rate and range", async () => {
  const { x, pointer } = await asset();
  const tracks = x.arrays.get(Number(await x.call(pointer, "tracks"))) ?? [];
  expect(tracks).toHaveLength(2);
  const [video, audio] = tracks;
  expect(x.text(Number(await x.call(video ?? 0, "mediaType")))).toBe(MediaType.Video);
  expect(x.text(Number(await x.call(audio ?? 0, "mediaType")))).toBe(MediaType.Audio);
  const [width, height] = await x.read(video ?? 0, "naturalSize", 2);
  expect([floatFromBits(width ?? 0), floatFromBits(height ?? 0)]).toEqual([640, 360]);
  expect(floatFromBits(Number(await x.call(video ?? 0, "nominalFrameRate")))).toBeCloseTo(30);
  expect(time((await x.read(video ?? 0, "timeRange", 12)).slice(6))).toBeCloseTo(10);
  expect(await x.call(video ?? 0, "trackID")).toBe(1);
  expect(await x.call(video ?? 0, "asset")).toBe(pointer);
});

test("tracksWithMediaType: filters by the media type constant", async () => {
  const { x, pointer } = await asset();
  const audio = Number(await x.call(pointer, "tracksWithMediaType:", x.string(MediaType.Audio)));
  expect(x.arrays.get(audio)).toHaveLength(1);
  const none = Number(await x.call(pointer, "tracksWithMediaType:", x.string(MediaType.Text)));
  expect(x.arrays.get(none)).toHaveLength(0);
});

test("naturalSize and playable report the video once loaded", async () => {
  const { x, pointer } = await asset();
  expect(await x.call(pointer, "isPlayable")).toBe(1);
  const [width, height] = await x.read(pointer, "naturalSize", 2);
  expect([floatFromBits(width ?? 0), floatFromBits(height ?? 0)]).toEqual([640, 360]);
});

test("loadValuesAsynchronouslyForKeys calls its handler after loading and statuses follow", async () => {
  const { x, pointer } = await asset();
  const key = x.string("duration");
  const error = 0x50;
  expect(await x.call(pointer, "statusOfValueForKey:error:", key, error)).toBe(0);
  await x.call(
    pointer,
    "loadValuesAsynchronouslyForKeys:completionHandler:",
    x.array([key]),
    0x400,
  );
  expect(await x.call(pointer, "statusOfValueForKey:error:", key, error)).toBe(KEY_STATUS.Loading);
  expect(x.called).toHaveLength(0);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x400 + 0x10000, args: [] }]);
  expect(await x.call(pointer, "statusOfValueForKey:error:", key, error)).toBe(KEY_STATUS.Loaded);
});

test("an asset whose file is missing fails to load with an AVError", async () => {
  const x = setup();
  const url = x.url({ kind: "bundle", path: "Payload/Game.app/missing.mov" });
  const pointer = Number(await x.callClass("AVURLAsset", "assetWithURL:", url));
  const key = x.string("tracks");
  await x.call(pointer, "loadValuesAsynchronouslyForKeys:completionHandler:", x.array([key]), 0);
  await x.settle();
  const slot = 0x50;
  expect(await x.call(pointer, "statusOfValueForKey:error:", key, slot)).toBe(KEY_STATUS.Failed);
  const failure = x.errors.get(x.memory.get(slot) ?? 0);
  expect(failure).toEqual({ code: -11800, domain: "AVFoundationErrorDomain" });
  expect(await x.call(pointer, "isPlayable")).toBe(0);
});

test("a key the asset does not know about fails", async () => {
  const { x, pointer } = await asset();
  const status = await x.call(pointer, "statusOfValueForKey:error:", x.string("bogus"), 0);
  expect(status).toBe(KEY_STATUS.Failed);
});
