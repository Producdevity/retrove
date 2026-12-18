import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { readTime, timeSeconds } from "./time";
import { setup } from "./test-host";

const time = (words: readonly number[]) => timeSeconds(readTime((i) => words[i] ?? 0, 0));
const floats = (words: readonly number[]) => words.map(floatFromBits);
const WORDS = { time: 6, range: 12, transform: 6, mapping: 24 };
const KEY_STATUS = { Loaded: 2, Failed: 3 };

async function tracks() {
  const x = setup();
  const asset = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL()));
  const [video = 0, audio = 0] = x.arrays.get(Number(await x.call(asset, "tracks"))) ?? [];
  return { x, video, audio };
}

test("data rate and sample length come from the sample table", async () => {
  const { x, video, audio } = await tracks();
  expect(floatFromBits(Number(await x.call(video, "estimatedDataRate")))).toBe(240000);
  expect(await x.call(video, "totalSampleDataLength")).toBe(300000n);
  expect(await x.call(audio, "totalSampleDataLength")).toBe(0n);
});

test("language and characteristics follow the track", async () => {
  const { x, video, audio } = await tracks();
  expect(x.text(Number(await x.call(video, "languageCode")))).toBe("eng");
  expect(await x.call(video, "extendedLanguageTag")).toBe(0);
  const visual = x.string("public.visual");
  const audible = x.string("public.audible");
  expect(await x.call(video, "hasMediaCharacteristic:", visual)).toBe(1);
  expect(await x.call(video, "hasMediaCharacteristic:", audible)).toBe(0);
  expect(await x.call(audio, "hasMediaCharacteristic:", audible)).toBe(1);
});

test("frame duration and transform describe a video track", async () => {
  const { x, video } = await tracks();
  expect(time(await x.read(video, "minFrameDuration", WORDS.time))).toBeCloseTo(1 / 30);
  expect(floats(await x.read(video, "preferredTransform", WORDS.transform))).toEqual([
    1, 0, 0, 1, 0, 0,
  ]);
});

test("a frame time snaps to the frame that shows it and times outside the track are invalid", async () => {
  const { x, video } = await tracks();
  const snapped = await x.read(
    video,
    "samplePresentationTimeForTrackTime:",
    WORDS.time,
    ...x.time(0.05),
  );
  expect(time(snapped)).toBeCloseTo(1 / 30, 2);
  const outside = await x.read(
    video,
    "samplePresentationTimeForTrackTime:",
    WORDS.time,
    ...x.time(11),
  );
  expect(time(outside)).toBeNaN();
});

test("one segment maps the whole track onto itself", async () => {
  const { x, video } = await tracks();
  const [segment = 0] = x.arrays.get(Number(await x.call(video, "segments"))) ?? [];
  expect(segment).not.toBe(0);
  expect(await x.call(segment, "isEmpty")).toBe(0);
  const mapping = await x.read(segment, "timeMapping", WORDS.mapping);
  expect(time(mapping.slice(WORDS.time))).toBeCloseTo(10);
  expect(time(mapping.slice(WORDS.range + WORDS.time))).toBeCloseTo(10);
  expect(await x.call(video, "segmentForTrackTime:", ...x.time(5))).toBe(segment);
  expect(await x.call(video, "segmentForTrackTime:", ...x.time(11))).toBe(0);
});

test("metadata and format lists are empty", async () => {
  const { x, video } = await tracks();
  for (const name of ["commonMetadata", "availableMetadataFormats", "formatDescriptions"])
    expect(x.arrays.get(Number(await x.call(video, name)))).toEqual([]);
});

test("a track's values are already loaded", async () => {
  const { x, video } = await tracks();
  await x.call(video, "loadValuesAsynchronouslyForKeys:completionHandler:", x.array([]), 0x300);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x300 + 0x10000, args: [] }]);
  const status = (key: string) => x.call(video, "statusOfValueForKey:error:", x.string(key), 0);
  expect(await status("naturalSize")).toBe(KEY_STATUS.Loaded);
  expect(await status("bogus")).toBe(KEY_STATUS.Failed);
});
