import { expect, test } from "vite-plus/test";
import { areaOf, EVERYWHERE, NOWHERE, rectOf, touched, transformedArea } from "./area";
import { bitmapFormat, bitmapPicture, FormatNumber, writeRow } from "./formats";
import type { Picture } from "./raster";
import { resized } from "./resizing";
import { clamped, projected, straightened, tiled, transformed } from "./sampling";
import { cropPicture, NOTHING, pixelPicture, solid, straightBytes } from "./sources";

/** Opaque gray pixels, the top row first. */
const grays = (width: number, ...values: number[]) =>
  pixelPicture({
    width,
    height: values.length / width,
    rgba: values.flatMap((value) => [value, value, value, 255]),
  });
/** The red bytes of an area, the top row first; `.` where it is transparent. */
const reds = (picture: Picture, area = picture.extent) => {
  const bytes = straightBytes(picture.render(area));
  return Array.from({ length: bytes.length / 4 }, (_, at) =>
    bytes[at * 4 + 3] ? bytes[at * 4] : ".",
  );
};

test("areas follow CGRectIntegral, and are infinite or null as Core Graphics has them", () => {
  expect(touched([0.5, 1, 2, 2.25])).toEqual({ left: 0, bottom: 1, right: 3, top: 4 });
  expect(touched([3, 3, -2, -1])).toEqual(areaOf(1, 2, 2, 1));
  // 0.1 as a float, times 1000, is a little over 100.
  expect(touched([0, 0, Math.fround(0.1) * 1000, 1])).toEqual(areaOf(0, 0, 100, 1));
  const everywhere = rectOf(EVERYWHERE);
  expect(touched([everywhere[0], everywhere[1], everywhere[2], everywhere[3]])).toEqual(EVERYWHERE);
  expect(rectOf(NOWHERE)).toEqual([Infinity, Infinity, 0, 0]);
  expect(transformedArea(areaOf(0, 0, 4, 2), [0, 1, -1, 0, 0, 0])).toEqual(areaOf(-2, 0, 2, 4));
});

test("an image has its lower left corner at the origin, and nothing around it", () => {
  const image = grays(2, 1, 2, 3, 4);
  expect(reds(image)).toEqual([1, 2, 3, 4]);
  expect(reds(image, areaOf(0, 0, 2, 1))).toEqual([3, 4]);
  expect(reds(image, areaOf(1, 1, 2, 2))).toEqual([".", ".", 2, "."]);
  expect(reds(NOTHING, areaOf(0, 0, 1, 1))).toEqual(["."]);
});

test("cropping keeps the place of the pixels", () => {
  const part = cropPicture(grays(3, 1, 2, 3, 4, 5, 6), areaOf(1, 0, 5, 1));
  expect(part.extent).toEqual(areaOf(1, 0, 2, 1));
  expect(reds(part)).toEqual([5, 6]);
  expect(cropPicture(part, areaOf(9, 9, 1, 1)).extent).toEqual(NOWHERE);
  expect(cropPicture(solid([1, 0, 0, 1]), areaOf(4, 5, 6, 7)).extent).toEqual(areaOf(4, 5, 6, 7));
});

test("whole moves, quarter turns and enlargements are exact", () => {
  const image = grays(2, 10, 20, 30, 40);
  const moved = transformed(image, [1, 0, 0, 1, 5, -3]);
  expect(moved.extent).toEqual(areaOf(5, -3, 2, 2));
  expect(reds(moved)).toEqual([10, 20, 30, 40]);
  // A quarter turn counterclockwise puts the right column on top.
  const turned = transformed(image, [0, 1, -1, 0, 0, 0]);
  expect(turned.extent).toEqual(areaOf(-2, 0, 2, 2));
  expect(reds(turned)).toEqual([20, 40, 10, 30]);
  const half = transformed(grays(2, 0, 100), [1, 0, 0, 1, 0.5, 0]);
  expect(half.extent).toEqual(areaOf(0, 0, 3, 1));
  const pixels = half.render(half.extent).data;
  // Half of each neighbor: the alpha runs out at both ends.
  expect([pixels[3], pixels[7], pixels[11]]).toEqual([0.5, 1, 0.5]);
  expect(pixels[4]).toBeCloseTo(50 / 255, 5);
  expect(transformed(image, [0, 0, 0, 0, 0, 0]).extent).toEqual(NOWHERE);
});

test("clamping goes on with the edge pixels and tiling repeats the image", () => {
  const image = grays(2, 1, 2, 3, 4);
  expect(clamped(image).extent).toEqual(EVERYWHERE);
  expect(reds(clamped(image), areaOf(-1, -1, 4, 4))).toEqual([
    1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4,
  ]);
  expect(reds(clamped(image), areaOf(50, 50, 2, 1))).toEqual([2, 2]);
  expect(reds(clamped(image), areaOf(-50, -50, 2, 1))).toEqual([3, 3]);
  expect(reds(clamped(image, [0, 1, -1, 0, 0, 0]), areaOf(5, 9, 1, 1))).toEqual([4]);
  expect(reds(tiled(image, [1, 0, 0, 1, 0, 0]), areaOf(-1, 0, 4, 2))).toEqual([
    2, 1, 2, 1, 4, 3, 4, 3,
  ]);
});

test("a straightened image still fills its extent", () => {
  const image = grays(4, ...Array.from({ length: 8 }, () => 90));
  const result = straightened(image, 0.3);
  expect(result.extent).toEqual(areaOf(0, 0, 4, 2));
  expect(reds(result)).toEqual(Array.from({ length: 8 }, () => 90));
  expect(reds(straightened(grays(2, 1, 2, 3, 4), Math.PI / 2))).toEqual([2, 4, 1, 3]);
});

test("a perspective to the corners of a rectangle is a scale", () => {
  const image = grays(2, 1, 2, 3, 4);
  const same = projected(image, {
    topLeft: [10, 2],
    topRight: [12, 2],
    bottomRight: [12, 0],
    bottomLeft: [10, 0],
  });
  expect(same.extent).toEqual(areaOf(10, 0, 2, 2));
  expect(reds(same)).toEqual([1, 2, 3, 4]);
});

test("resizing keeps flat colors flat up to the edges", () => {
  const image = grays(4, ...Array.from({ length: 16 }, () => 77));
  const small = resized(image, 0.5, 0.25);
  expect(small.extent).toEqual(areaOf(0, 0, 2, 1));
  expect(reds(small)).toEqual([77, 77]);
  expect(reds(resized(image, 2, 1))).toEqual(Array.from({ length: 32 }, () => 77));
  const step = reds(resized(grays(2, 0, 255), 4, 1));
  expect(step[0]).toBe(0);
  expect(step[7]).toBe(255);
  expect(Number(step[3]) + Number(step[4])).toBe(255);
});

test("bitmaps are premultiplied rows from the top, in every format", () => {
  const argb = bitmapFormat(FormatNumber.kCIFormatARGB8);
  if (!argb) throw new Error("No ARGB8");
  // Half transparent red over a row of padding, then opaque blue.
  const bytes = Uint8Array.of(128, 128, 0, 0, 9, 9, 9, 9, 255, 0, 0, 255);
  const image = bitmapPicture(bytes, { width: 1, height: 2, rowBytes: 8, format: argb });
  if (!image) throw new Error("No bitmap");
  expect([...straightBytes(image.render(image.extent))]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
  const row = (number: number, line: number) => {
    const format = bitmapFormat(number);
    if (!format) throw new Error("No format");
    const target = new Uint8Array(format.sample.bytes * 4);
    writeRow(image.render(image.extent), line, format, target);
    return target;
  };
  expect([...row(FormatNumber.kCIFormatBGRA8, 0)]).toEqual([0, 0, 128, 128]);
  expect([...row(FormatNumber.kCIFormatRGBA8, 1)]).toEqual([0, 0, 255, 255]);
  // 1 is 0x3c00 as a half.
  expect([...row(FormatNumber.kCIFormatRGBAh, 1)]).toEqual([0, 0, 0, 0, 0, 0x3c, 0, 0x3c]);
  expect([...new Float32Array(row(FormatNumber.kCIFormatRGBAf, 1).buffer)]).toEqual([0, 0, 1, 1]);
  expect(bitmapPicture(bytes, { width: 1, height: 3, rowBytes: 8, format: argb })).toBeUndefined();
});
