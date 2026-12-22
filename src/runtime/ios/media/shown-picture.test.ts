import { expect, test } from "vite-plus/test";
import { FakeVideo } from "../avfoundation/fake-video";
import type { MoviePicture } from "./movie-picture";
import { bars, paddedSides, pictureSize, ShownPicture } from "./shown-picture";

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
const video = (videoWidth: number, videoHeight: number) => ({ videoWidth, videoHeight });
const picture = (width: number, height: number, turn = IDENTITY): MoviePicture => ({
  size: { width, height },
  frame: { width, height },
  transform: turn,
});

test("the columns and rows beyond the file's size are padding", () => {
  const wide = picture(1279, 720);
  expect(paddedSides(video(1280, 720), wide)).toEqual([0, 1, 0, 0]);
  expect(paddedSides(video(1280, 736), wide)).toEqual([0, 1, 16, 0]);
  expect(paddedSides(video(1279, 720), wide)).toBeUndefined();
  expect(paddedSides(video(0, 0), wide)).toBeUndefined();
});

test("a rotated movie has its padding on other sides", () => {
  const sides = (a: number, b: number, c: number, d: number, size: ReturnType<typeof video>) =>
    paddedSides(size, picture(60, 40, { ...IDENTITY, a, b, c, d }));
  expect(sides(0, 1, -1, 0, video(48, 64))).toEqual([0, 0, 4, 8]);
  expect(sides(-1, 0, 0, -1, video(64, 48))).toEqual([8, 0, 0, 4]);
  expect(sides(0, -1, 1, 0, video(48, 64))).toEqual([4, 8, 0, 0]);
});

test("pixels that are not square are no padding", () => {
  expect(paddedSides(video(853, 480), picture(720, 480))).toBeUndefined();
  expect(paddedSides(video(640, 360), picture(642, 360))).toBeUndefined();
});

test("the size is that of the file once the movie has loaded", () => {
  const wide = picture(1279, 720);
  expect(pictureSize(video(1280, 720), wide)).toEqual({ width: 1279, height: 720 });
  expect(pictureSize(video(0, 0), wide)).toEqual({ width: 0, height: 0 });
  expect(pictureSize(video(1280, 720), undefined)).toEqual({ width: 1280, height: 720 });
});

test("a fitted picture has bars where it does not fill the element", () => {
  const element = { width: 300, height: 100 };
  const square = { width: 50, height: 50 };
  expect(bars(element, square, "contain")).toEqual({ width: 100, height: 0 });
  expect(bars(element, square, "none")).toEqual({ width: 125, height: 25 });
  expect(bars(element, { width: 400, height: 80 }, "none")).toEqual({ width: 0, height: 10 });
  for (const fit of ["cover", "fill"])
    expect(bars(element, square, fit)).toEqual({ width: 0, height: 0 });
});

test("the bars follow the size of the element and the scaling mode", async () => {
  const element = new FakeVideo({ width: 64, height: 48, seconds: 1 });
  const shown = new ShownPicture(element, picture(48, 48));
  element.style.objectFit = "contain";
  shown.resize({ width: 300, height: 100 });
  expect([element.style.viewBox, element.style.padding]).toEqual(["", ""]);
  element.src = "blob:movie";
  await expect.poll(() => element.style.viewBox).toBe("inset(0px 17px 0px 0px)");
  expect(element.style.padding).toBe("0px 100px");
  shown.resize({ width: 100, height: 200 });
  expect(element.style.padding).toBe("50px 0px");
  element.style.objectFit = "fill";
  shown.update();
  expect(element.style.padding).toBe("0px 0px");
});
