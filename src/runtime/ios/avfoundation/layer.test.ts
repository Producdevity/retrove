import { expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../abi/scalars";
import { Gravity } from "./constants";
import { movieFile } from "./mp4-fixture";
import { videoRect } from "./gravity";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const BOUNDS = [0, 0, 400, 400] as const;
const PICTURE = [640, 360] as const;

test("aspect fit centres the picture and leaves bars", () => {
  const [x, y, width, height] = videoRect(BOUNDS, PICTURE, Gravity.ResizeAspect);
  expect([x, width]).toEqual([0, 400]);
  expect(height).toBeCloseTo(225);
  expect(y).toBeCloseTo(87.5);
});

test("aspect fill covers the bounds and overflows one axis", () => {
  const [x, y, width, height] = videoRect(BOUNDS, PICTURE, Gravity.ResizeAspectFill);
  expect([y, height]).toEqual([0, 400]);
  expect(width).toBeCloseTo(711.11, 1);
  expect(x).toBeCloseTo(-155.56, 1);
});

test("resize stretches to the bounds and an empty picture has no rect", () => {
  expect(videoRect(BOUNDS, PICTURE, Gravity.Resize)).toEqual(BOUNDS);
  expect(videoRect(BOUNDS, [0, 0], Gravity.Resize)).toEqual([0, 0, 0, 0]);
});

async function layer(x: Harness = setup()) {
  const player = Number(await x.callClass("AVPlayer", "playerWithURL:", x.bundleURL()));
  const pointer = Number(await x.callClass("AVPlayerLayer", "playerLayerWithPlayer:", player));
  return { x, player, pointer };
}

test("a layer shows its player and defaults to aspect fit", async () => {
  const { x, player, pointer } = await layer();
  expect(await x.call(pointer, "player")).toBe(player);
  expect(x.text(Number(await x.call(pointer, "videoGravity")))).toBe(Gravity.ResizeAspect);
  expect(x.autoreleased).toContain(pointer);
});

test("the element the compositor places is the current item's video, drawn per gravity", async () => {
  const { x, pointer } = await layer();
  expect(x.avfoundation.videoForLayer(pointer)).toBe(x.videos[0]);
  await x.call(pointer, "setVideoGravity:", x.string(Gravity.ResizeAspectFill));
  expect(x.videos[0]?.style.objectFit).toBe("cover");
  await x.call(pointer, "setVideoGravity:", x.string(Gravity.Resize));
  expect(x.videos[0]?.style.objectFit).toBe("fill");
  await x.call(pointer, "setVideoGravity:", x.string(Gravity.ResizeAspect));
  expect(x.videos[0]?.style.objectFit).toBe("contain");
  expect(x.avfoundation.videoForLayer(0xdead)).toBeUndefined();
});

test("an unknown gravity raises", async () => {
  const { x, pointer } = await layer();
  await expect(
    Promise.resolve(x.call(pointer, "setVideoGravity:", x.string("bogus"))),
  ).rejects.toThrow(/Invalid video gravity/);
});

test("readyForDisplay turns on through KVO once a frame can be shown", async () => {
  const { x, pointer } = await layer();
  expect(await x.call(pointer, "isReadyForDisplay")).toBe(0);
  await x.settle();
  expect(await x.call(pointer, "isReadyForDisplay")).toBe(1);
  expect(x.events).toContain(`will readyForDisplay ${pointer}`);
  expect(x.events).toContain(`did readyForDisplay ${pointer}`);
});

test("videoRect reports where the picture lands inside the layer bounds", async () => {
  const { x, pointer } = await layer();
  x.bounds.set(pointer, [0, 0, 400, 400].map(floatBits));
  await x.settle();
  const [rx, ry, width, height] = (await x.read(pointer, "videoRect", 4)).map(floatFromBits);
  expect([rx, width]).toEqual([0, 400]);
  expect(height).toBeCloseTo(225);
  expect(ry).toBeCloseTo(87.5);
});

test("videoRect is empty without a player", async () => {
  const x = setup();
  const pointer = Number(await x.callClass("AVPlayerLayer", "playerLayerWithPlayer:", 0));
  x.bounds.set(pointer, [0, 0, 100, 100].map(floatBits));
  expect(await x.read(pointer, "videoRect", 4)).toEqual([0, 0, 0, 0]);
});

test("setting another player moves the picture and releases the old player", async () => {
  const { x, player, pointer } = await layer();
  const next = Number(await x.callClass("AVPlayer", "playerWithURL:", x.bundleURL()));
  await x.call(pointer, "setPlayer:", next);
  expect(x.released).toContain(player);
  expect(x.avfoundation.videoForLayer(pointer)).toBe(x.videos[1]);
});

test("deallocating the layer releases its player and runs the CALayer dealloc", async () => {
  const { x, player, pointer } = await layer();
  await x.call(pointer, "dealloc");
  expect(x.released).toContain(player);
  expect(x.deallocated).toEqual([["CALayer", pointer]]);
});

test("a movie whose frames are wider than its file is cut for every gravity", async () => {
  const x = setup({ width: 1280, height: 720, seconds: 10 });
  for (const path of x.files.keys()) x.files.set(path, movieFile(false, [1279, 720]));
  const { player, pointer } = await layer(x);
  await x.settle();
  for (const gravity of Object.values(Gravity)) {
    await x.call(pointer, "setVideoGravity:", x.string(gravity));
    expect(x.videos[0]?.style.objectViewBox).toBe("inset(0px 2px 0px 0px)");
  }
  const size = async (self: number, selector: string) =>
    (await x.read(self, selector, 2)).map(floatFromBits);
  const item = Number(await x.call(player, "currentItem"));
  expect(await size(item, "presentationSize")).toEqual([1279, 720]);
  expect(await size(Number(await x.call(item, "asset")), "naturalSize")).toEqual([1279, 720]);
  await x.call(pointer, "setVideoGravity:", x.string(Gravity.ResizeAspect));
  x.bounds.set(pointer, [0, 0, 2558, 1440].map(floatBits));
  const rect = (await x.read(pointer, "videoRect", 4)).map(floatFromBits);
  expect(rect).toEqual([0, 0, 2558, 1440]);
});
