import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { MEDIA_EVENT_MS } from "./media-event";
import { setup } from "./test-host";

const offline = vi.hoisted(() => () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});
vi.mock("./metadata/asset-metadata", offline);
vi.mock("./selection/selection", offline);
vi.mock("./reading/track-formats", offline);
vi.mock("./logs/item-log", offline);
vi.mock("./mixing/item-mix", offline);
vi.mock("./outputs/item-timebase", offline);

async function opened(x = setup()) {
  const asset = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL())),
    item = Number(await x.callClass("AVPlayerItem", "playerItemWithAsset:", asset));
  await x.settle();
  return { x, asset, item };
}

test("code that cannot be loaded leaves the answers the app got before", async () => {
  const { x, asset, item } = await opened(),
    list = async (self: number, name: string) => x.arrays.get(Number(await x.call(self, name, 7)));
  for (const name of [
    "commonMetadata",
    "availableMetadataFormats",
    "metadataForFormat:",
    "availableMediaCharacteristicsWithMediaSelectionOptions",
  ])
    expect(await list(asset, name)).toEqual([]);
  for (const name of ["creationDate", "lyrics", "mediaSelectionGroupForMediaCharacteristic:"])
    expect(await x.call(asset, name, 7)).toBe(0);
  const [track = 0] = (await list(asset, "tracks")) ?? [];
  expect(await list(track, "formatDescriptions")).toEqual([]);
  for (const name of ["accessLog", "errorLog", "selectedMediaOptionInMediaSelectionGroup:"])
    expect(await x.call(item, name, 7)).toBe(0);
  await x.call(item, "selectMediaOption:inMediaSelectionGroup:", 7, 8);
  await x.call(item, "setAudioMix:", 9);
  expect(await x.call(item, "audioMix")).toBe(9);
});

test("an asset whose element says nothing is described by its file", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const x = setup({ width: 1, height: 1, seconds: 1, held: true }),
    asset = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL())),
    tracks = x.call(asset, "tracks");
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(MEDIA_EVENT_MS);
  expect(x.arrays.get(Number(await tracks))).toHaveLength(2);
  expect(await x.call(asset, "isPlayable")).toBe(1);
});
