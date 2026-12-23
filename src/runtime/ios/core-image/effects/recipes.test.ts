import { expect, test } from "vite-plus/test";
import { areaOf } from "../image/area";
import type { Color } from "../image/raster";
import { cropPicture, solid } from "../image/sources";
import { changed, output, type Given } from "./test-host";

/** Colors and results measured on macOS. */
type Rgb = readonly [number, number, number];
type Points = readonly (readonly [color: Rgb, result: Rgb])[];
const gray = (value: number): Rgb => [value, value, value];
const BLACK = gray(0),
  WHITE = gray(1),
  RED: Rgb = [1, 0, 0],
  GREEN: Rgb = [0, 1, 0],
  BLUE: Rgb = [0, 0, 1],
  SKIN: Rgb = [0.8, 0.3, 0.1],
  SKY: Rgb = [0.2, 0.6, 0.9],
  SAND: Rgb = [0.9, 0.8, 0.3];

/** The furthest any channel is from what was measured. */
const distance = (name: string, points: Points, given: Given = {}): number =>
  Math.max(
    ...points.flatMap(([color, result]) =>
      result.map((value, channel) =>
        Math.abs((changed(name, [...color, 1], given)[channel] ?? NaN) - value),
      ),
    ),
  );

test("sepia bends the brightness for each color", () => {
  expect(changed("CISepiaTone", [0.5, 0.5, 0.5, 1])).toEqual([0.5824, 0.4659, 0.2442, 1]);
  expect(changed("CISepiaTone", [1, 1, 1, 1])).toEqual([1, 0.989, 0.921, 1]);
  // Green has the brightness 0.7152.
  expect(changed("CISepiaTone", [0, 1, 0, 1])).toEqual([0.7699, 0.6872, 0.4847, 1]);
  expect(changed("CISepiaTone", [0.5, 0.5, 0.5, 1], { inputIntensity: 0.5 })).toEqual([
    0.5412, 0.4829, 0.3721, 1,
  ]);
  expect(changed("CISepiaTone", [0.1, 0.2, 0.3, 1], { inputIntensity: 0 })).toEqual([
    0.1, 0.2, 0.3, 1,
  ]);
});

test("monochrome lays its color over the brightness", () => {
  // The default color is 0.6, 0.45, 0.3.
  expect(changed("CIColorMonochrome", [1, 1, 1, 1])).toEqual([1, 1, 1, 1]);
  expect(changed("CIColorMonochrome", [0.25, 0.25, 0.25, 1])).toEqual([0.3, 0.225, 0.15, 1]);
  expect(changed("CIColorMonochrome", [0.75, 0.75, 0.75, 1])).toEqual([0.8, 0.725, 0.65, 1]);
  expect(changed("CIColorMonochrome", [0.25, 0.25, 0.25, 0.5], { inputIntensity: 0.5 })).toEqual([
    0.1375, 0.1187, 0.1, 0.5,
  ]);
});

test("a hue turns as in SVG and is not limited", () => {
  expect(changed("CIHueAdjust", [1, 0, 0, 1], { inputAngle: Math.PI / 2 })).toEqual([
    0, 0.356, -0.574, 1,
  ]);
  expect(changed("CIHueAdjust", [1, 0, 0, 1], { inputAngle: Math.PI })).toEqual([
    -0.574, 0.426, 0.426, 1,
  ]);
  expect(changed("CIHueAdjust", [0.5, 0.5, 0.5, 1], { inputAngle: 1 })).toEqual([0.5, 0.5, 0.5, 1]);
  expect(changed("CIHueAdjust", [0.2, 0.6, 0.9, 1])).toEqual([0.2, 0.6, 0.9, 1]);
});

test("posterizing rounds halves up", () => {
  const six = { inputLevels: 6 };
  expect(changed("CIColorPosterize", [0.3, 0.9, 0.29, 1], six)).toEqual([0.4, 1, 0.2, 1]);
  expect(changed("CIColorPosterize", [0.24, 0.26, 0.9, 1], { inputLevels: 3 })).toEqual([
    0, 0.5, 1, 1,
  ]);
});

test("vibrance spares vivid colors and skin", () => {
  const near = (inputAmount: number, results: readonly Rgb[]) =>
    distance(
      "CIVibrance",
      [RED, SKIN, SKY, SAND].map((color, index) => [color, results[index] ?? BLACK] as const),
      { inputAmount },
    );
  const least = near(-1, [
      [0.434, 0.283, 0.283],
      [0.751, 0.312, 0.137],
      [0.456, 0.577, 0.667],
      [0.767, 0.724, 0.51],
    ]),
    less = near(-0.5, [
      [0.717, 0.142, 0.142],
      [0.776, 0.306, 0.118],
      [0.328, 0.588, 0.783],
      [0.833, 0.762, 0.405],
    ]),
    more = near(0.5, [
      [1, 0, 0],
      [0.818, 0.296, 0.087],
      [0.116, 0.608, 0.977],
      [0.961, 0.835, 0.204],
    ]),
    most = near(1, [
      [1, 0, 0],
      [0.82, 0.295, 0.085],
      [0.108, 0.608, 0.984],
      [0.97, 0.84, 0.189],
    ]);
  for (const reached of [least, less, more, most]) expect(reached).toBeLessThan(0.004);
  for (const value of [0, 0.4, 1])
    expect(distance("CIVibrance", [[gray(value), gray(value)]], { inputAmount: 1 })).toBeLessThan(
      1e-6,
    );
});

test("photo effects are close to the measured colors", () => {
  const noir: Points = [
      [gray(0.25), gray(0.157)],
      [gray(0.5), gray(0.467)],
      [gray(0.75), gray(0.788)],
      [SKIN, gray(0.467)],
      [SKY, gray(0.027)],
      [SAND, gray(0.695)],
      [RED, gray(0.529)],
      [GREEN, gray(0.047)],
      [BLUE, gray(0)],
      [WHITE, gray(0.996)],
    ],
    mono: Points = [
      [gray(0.25), gray(0.224)],
      [gray(0.5), gray(0.506)],
      [gray(0.75), gray(0.796)],
      [SKIN, gray(0.456)],
      [SKY, gray(0.609)],
      [SAND, gray(0.85)],
      [RED, gray(0.518)],
      [GREEN, gray(0.922)],
      [BLUE, gray(0.259)],
    ],
    tonal: Points = [
      [BLACK, gray(0.094)],
      [gray(0.25), gray(0.345)],
      [gray(0.5), gray(0.61)],
      [gray(0.75), gray(0.808)],
      [WHITE, gray(0.922)],
      [SKIN, gray(0.533)],
      [SKY, gray(0.623)],
      [SAND, gray(0.824)],
    ];
  const chrome: Points = [
      [SKIN, [0.995, 0.399, 0]],
      [SKY, [0.41, 0.704, 0.944]],
      [gray(0.5), [0.624, 0.634, 0.629]],
    ],
    instant: Points = [
      [BLACK, [0.122, 0.094, 0.188]],
      [gray(0.5), [0.742, 0.646, 0.627]],
      [SKY, [0.612, 0.662, 0.736]],
    ];
  expect(distance("CIPhotoEffectNoir", noir)).toBeLessThan(0.002);
  expect(distance("CIPhotoEffectMono", mono)).toBeLessThan(0.015);
  expect(distance("CIPhotoEffectTonal", tonal)).toBeLessThan(0.002);
  expect(distance("CIPhotoEffectChrome", chrome)).toBeLessThan(0.01);
  expect(distance("CIPhotoEffectInstant", instant)).toBeLessThan(0.002);
});

test("a large picture, whose curves are sampled, has the colors of a small one", () => {
  const color: Color = [0.003, 0.41, 0.87, 0.75],
    large = cropPicture(solid(color), areaOf(0, 0, 64, 64)),
    names = ["CISepiaTone", "CIColorMonochrome", "CIColorPosterize", "CIPhotoEffectInstant"];
  for (const name of names) {
    const { data } = output(name, { inputImage: large }).render(large.extent);
    changed(name, color).forEach((value, channel) =>
      expect(data.at(channel - 4), name).toBeCloseTo(value, 3),
    );
  }
});
