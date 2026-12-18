import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { MediaType } from "./constants";
import { movieFile } from "./mp4-fixture";
import { setup } from "./test-host";

const MOVIE = "Payload/Game.app/intro.mov";

async function asset(turned = false) {
  const x = setup();
  if (turned) x.files.set(MOVIE, movieFile(true));
  const pointer = Number(await x.callClass("AVURLAsset", "assetWithURL:", x.bundleURL()));
  return { x, pointer };
}

test("tracks are found by media characteristic", async () => {
  const { x, pointer } = await asset();
  const find = async (characteristic: string) => {
    const list = x.arrays.get(
      Number(await x.call(pointer, "tracksWithMediaCharacteristic:", x.string(characteristic))),
    );
    return Promise.all(
      (list ?? []).map(async (track) => x.text(Number(await x.call(track, "mediaType")))),
    );
  };
  expect(await find("public.visual")).toEqual([MediaType.Video]);
  expect(await find("public.audible")).toEqual([MediaType.Audio]);
  expect(await find("public.legible")).toEqual([]);
});

test("the next unused track ID follows the container's tracks", async () => {
  const { x, pointer } = await asset();
  expect(await x.call(pointer, "unusedTrackID")).toBe(3);
});

test("the preferred transform is the first video track's matrix", async () => {
  const upright = await asset();
  const words = await upright.x.read(upright.pointer, "preferredTransform", 6);
  expect(words.map(floatFromBits)).toEqual([1, 0, 0, 1, 0, 0]);
  const turned = await asset(true);
  const rotated = await turned.x.read(turned.pointer, "preferredTransform", 6);
  expect(rotated.map(floatFromBits)).toEqual([0, 1, -1, 0, 0, 0]);
});

test("an asset has no metadata, chapters, lyrics or selection groups", async () => {
  const { x, pointer } = await asset();
  for (const name of [
    "commonMetadata",
    "availableMetadataFormats",
    "availableChapterLocales",
    "trackGroups",
  ])
    expect(x.arrays.get(Number(await x.call(pointer, name)))).toEqual([]);
  for (const name of [
    "creationDate",
    "lyrics",
    "isCompatibleWithSavedPhotosAlbum",
    "referenceRestrictions",
  ])
    expect(await x.call(pointer, name)).toBe(0);
  await x.call(pointer, "cancelLoading");
});

test("URL assets report the types the page can play", async () => {
  const { x } = await asset();
  expect(
    await x.callClass("AVURLAsset", "isPlayableExtendedMIMEType:", x.string("video/mp4")),
  ).toBe(1);
  expect(
    await x.callClass("AVURLAsset", "isPlayableExtendedMIMEType:", x.string("text/html")),
  ).toBe(0);
  const mime = x.arrays.get(Number(await x.callClass("AVURLAsset", "audiovisualMIMETypes"))) ?? [];
  expect(mime.map((type) => x.text(type))).toContain("video/mp4");
  expect(mime.map((type) => x.text(type))).not.toContain("audio/x-caf");
  const uti = x.arrays.get(Number(await x.callClass("AVURLAsset", "audiovisualTypes"))) ?? [];
  expect(uti.map((type) => x.text(type))).toContain("public.mpeg-4");
});

test("a URL asset has no resource loader", async () => {
  const { x, pointer } = await asset();
  expect(await x.call(pointer, "resourceLoader")).toBe(0);
  expect(await x.call(pointer, "compatibleTrackForCompositionTrack:", 0x55)).toBe(0);
});
