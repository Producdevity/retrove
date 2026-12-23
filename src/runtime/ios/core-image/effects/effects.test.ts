import { expect, test } from "vite-plus/test";
import { areaOf, EVERYWHERE, NOWHERE } from "../image/area";
import type { Color } from "../image/raster";
import { cropPicture, pixelPicture, solid } from "../image/sources";
import { changed, dot, output, pixel, type Given } from "./test-host";
import { curveThrough } from "./tables";

test("color adjustments work on colors that are not premultiplied", () => {
  // 0.4 at half alpha becomes 0.6, stored as 0.3.
  expect(changed("CIColorInvert", [0.4, 1, 0, 0.5])).toEqual([0.3, 0, 0.5, 0.5]);
  expect(changed("CIExposureAdjust", [0.2, 0.1, 0, 1], { inputEV: 1 })).toEqual([0.4, 0.2, 0, 1]);
  expect(changed("CIGammaAdjust", [0.5, 1, 0, 1], { inputPower: 2 })).toEqual([0.25, 1, 0, 1]);
  expect(changed("CIWhitePointAdjust", [0.5, 1, 1, 1], { inputColor: [1, 0.5, 0.2, 1] })).toEqual([
    0.5, 0.5, 0.2, 1,
  ]);
  // The luma of green is 0.7154.
  expect(changed("CIColorControls", [0, 1, 0, 1], { inputSaturation: 0 })).toEqual([
    0.7154, 0.7154, 0.7154, 1,
  ]);
  // (0.6 + 0.1 - 0.5) * 2 + 0.5
  expect(
    changed("CIColorControls", [0.6, 0.6, 0.6, 1], { inputBrightness: 0.1, inputContrast: 2 }),
  ).toEqual([0.9, 0.9, 0.9, 1]);
  expect(changed("CIHueAdjust", [1, 0, 0, 1], { inputAngle: (Math.PI * 2) / 3 })).toEqual([
    0, 1, 0, 1,
  ]);
  // The mean is 0.5 and the most 0.9: 0.4 * 3 * 0.5 of the way away from 0.9.
  expect(changed("CIVibrance", [0.9, 0.5, 0.1, 1], { inputAmount: 0.5 })).toEqual([
    0.9, 0.26, -0.38, 1,
  ]);
});

test("a color matrix takes rows, and a bias that also reaches alpha", () => {
  const swap = {
    inputRVector: [0, 0, 1, 0],
    inputGVector: [0.5, 0.5, 0, 0],
    inputBVector: [0, 0, 0, 1],
    inputAVector: [0, 0, 0, 0.5],
    inputBiasVector: [0.1, 0, 0, 0.25],
  };
  // Red 0.6 + 0.1, green 0.3, blue the alpha 1, alpha 0.75.
  expect(changed("CIColorMatrix", [0.2, 0.4, 0.6, 1], swap)).toEqual([0.525, 0.225, 0.75, 0.75]);
  expect(changed("CIColorMatrix", [0.2, 0.4, 0.6, 1])).toEqual([0.2, 0.4, 0.6, 1]);
  const image = output("CIColorMatrix", { inputImage: dot(0, 0, 0, 0), ...swap });
  expect(pixel(image)[3]).toBe(0.25);
  expect(pixel(image, 5)).toEqual([0, 0, 0, 0]);
});

test("color effects", () => {
  expect(changed("CIColorMonochrome", [1, 1, 1, 1])).toEqual([0.6, 0.45, 0.3, 1]);
  expect(changed("CIColorMonochrome", [1, 1, 1, 1], { inputIntensity: 0.5 })).toEqual([
    0.8, 0.725, 0.65, 1,
  ]);
  expect(changed("CISepiaTone", [0.5, 0.5, 0.5, 1])).toEqual([0.6755, 0.6015, 0.4685, 1]);
  expect(changed("CISepiaTone", [0.1, 0.2, 0.3, 1], { inputIntensity: 0 })).toEqual([
    0.1, 0.2, 0.3, 1,
  ]);
  expect(changed("CIFalseColor", [0, 0, 0, 1])).toEqual([0.3, 0, 0, 1]);
  expect(changed("CIFalseColor", [1, 1, 1, 1])).toEqual([1, 0.9, 0.8, 1]);
  expect(changed("CIColorPosterize", [0.24, 0.26, 0.9, 1], { inputLevels: 3 })).toEqual([
    0, 0.5, 1, 1,
  ]);
  expect(changed("CIMaskToAlpha", [1, 1, 1, 1])).toEqual([1, 1, 1, 1]);
  expect(changed("CIMaskToAlpha", [0, 1, 0, 1])).toEqual([0.7154, 0.7154, 0.7154, 0.7154]);
  expect(changed("CIPhotoEffectMono", [0, 1, 0, 1])).toEqual([0.7154, 0.7154, 0.7154, 1]);
});

test("curves, maps and cubes", () => {
  const identity = curveThrough([0, 0.25, 0.5, 0.75, 1].map((at) => [at, at]));
  for (const at of [0, 0.1, 0.33, 0.8, 1]) expect(identity(at)).toBeCloseTo(at, 6);
  const darker = { inputPoint2: [0.5, 0.3], inputPoint1: [0.25, 0.1] };
  expect(changed("CIToneCurve", [0.5, 0.25, 1, 1], darker)).toEqual([0.3, 0.1, 1, 1]);
  // The gradient runs from green to blue in three pixels.
  const gradient = pixelPicture({
    width: 3,
    height: 1,
    rgba: [0, 255, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255],
  });
  expect(changed("CIColorMap", [0.3, 0.25, 1, 1], { inputGradientImage: gradient })).toEqual([
    0, 0.5, 1, 1,
  ]);
  // A cube of two that swaps red and blue; red changes fastest.
  const cube = Array.from({ length: 8 }, (_, at) => [(at >> 2) & 1, (at >> 1) & 1, at & 1, 1]);
  const bytes = new Uint8Array(new Float32Array(cube.flat()).buffer);
  expect(changed("CIColorCube", [0.2, 0.4, 0.6, 1], { inputCubeData: bytes })).toEqual([
    0.6, 0.4, 0.2, 1,
  ]);
  expect(() => changed("CIColorCube", [0, 0, 0, 1], { inputCubeData: bytes.slice(4) })).toThrow();
});

test("compositing", () => {
  const over = { inputBackgroundImage: dot(0, 0, 1, 1) };
  const red: Color = [1, 0, 0, 0.25];
  expect(changed("CISourceOverCompositing", red, over)).toEqual([0.25, 0, 0.75, 1]);
  expect(changed("CISourceAtopCompositing", red, over)).toEqual([0.25, 0, 0.75, 1]);
  expect(changed("CISourceInCompositing", red, over)).toEqual([0.25, 0, 0, 0.25]);
  expect(changed("CISourceOutCompositing", red, over)).toEqual([0, 0, 0, 0]);
  expect(changed("CIAdditionCompositing", red, over)).toEqual([0.25, 0, 1, 1]);
  expect(changed("CIMultiplyCompositing", [0.5, 0, 0.5, 1], over)).toEqual([0, 0, 0.5, 1]);
  expect(changed("CIMaximumCompositing", red, over)).toEqual([0.25, 0, 1, 1]);
  expect(changed("CIMinimumCompositing", red, over)).toEqual([0, 0, 0, 0.25]);
  expect(changed("CISourceOverCompositing", red)).toEqual([0.25, 0, 0, 0.25]);
  const right = cropPicture(solid([0, 1, 0, 1]), areaOf(3, 0, 1, 2));
  const extent = (name: string) =>
    output(name, { inputImage: dot(1, 0, 0, 1), inputBackgroundImage: right }).extent;
  expect(extent("CISourceOverCompositing")).toEqual(areaOf(0, 0, 4, 2));
  expect(extent("CIMultiplyCompositing")).toEqual(NOWHERE);
  expect(extent("CISourceAtopCompositing")).toEqual(right.extent);
});

test("blend modes mix with the background only where there is one", () => {
  const blend = (mode: string, source: Color, below: Color) =>
    changed(`CI${mode}BlendMode`, source, { inputBackgroundImage: dot(...below) });
  const [top, under]: [Color, Color] = [
    [0.5, 0.25, 1, 1],
    [0.4, 0.8, 0.5, 1],
  ];
  expect(blend("Multiply", top, under)).toEqual([0.2, 0.2, 0.5, 1]);
  expect(blend("Screen", top, under)).toEqual([0.7, 0.85, 1, 1]);
  // The background decides: 2 * 0.4 * 0.5, then the screen of 0.6 and 0.25.
  expect(blend("Overlay", top, under)).toEqual([0.4, 0.7, 1, 1]);
  expect(blend("HardLight", top, under)).toEqual([0.4, 0.4, 1, 1]);
  expect(blend("Difference", top, under)).toEqual([0.1, 0.55, 0.5, 1]);
  expect(blend("Exclusion", top, under)).toEqual([0.5, 0.65, 0.5, 1]);
  expect(blend("ColorDodge", top, under)).toEqual([0.8, 1, 1, 1]);
  expect(blend("ColorBurn", top, under)).toEqual([0, 0.2, 0.5, 1]);
  expect(blend("SoftLight", [0.25, 0.5, 1, 1], [0.4, 0.8, 0.25, 1])).toEqual([0.28, 0.8, 0.5, 1]);
  // Half transparent white times black, on half transparent black.
  expect(blend("Multiply", [1, 1, 1, 0.5], [0, 0, 0, 0.5])).toEqual([0.25, 0.25, 0.25, 0.75]);
  // A gray source has no saturation; the background keeps its luminance.
  expect(blend("Saturation", [0.5, 0.5, 0.5, 1], [1, 0, 0, 1])).toEqual([0.3, 0.3, 0.3, 1]);
  expect(blend("Luminosity", [0.3, 0.3, 0.3, 1], [0.6, 0.6, 0.6, 1])).toEqual([0.3, 0.3, 0.3, 1]);
  expect(blend("Color", [0.7, 0.7, 0.7, 1], [0, 1, 0, 1])).toEqual([0.59, 0.59, 0.59, 1]);
});

test("masks and dissolves", () => {
  const given = { inputBackgroundImage: dot(0, 0, 1, 1), inputMaskImage: dot(0, 0.25, 0, 1) };
  expect(changed("CIBlendWithMask", [1, 0, 0, 1], given)).toEqual([0.25, 0, 0.75, 1]);
  expect(changed("CIBlendWithAlphaMask", [1, 0, 0, 1], given)).toEqual([1, 0, 0, 1]);
  const target = { inputTargetImage: dot(0, 1, 0, 1), inputTime: 0.75 };
  expect(changed("CIDissolveTransition", [1, 0, 0, 1], target)).toEqual([0.25, 0.75, 0, 1]);
});

test("pixellated cells have the average of their pixels", () => {
  const image = pixelPicture({
    width: 4,
    height: 2,
    rgba: [0, 255, 51, 51, 255, 0, 51, 51].flatMap((value) => [value, value, value, 255]),
  });
  const cells = output("CIPixellate", { inputImage: image, inputCenter: [0, 0], inputScale: 2 });
  expect(cells.extent).toEqual(image.extent);
  expect(pixel(cells, 0, 1)).toEqual([0.5, 0.5, 0.5, 1]);
  expect(pixel(cells, 3, 0)).toEqual([0.2, 0.2, 0.2, 1]);
});

test("a vignette darkens the corners and not the middle", () => {
  const image = cropPicture(solid([1, 1, 1, 1]), areaOf(0, 0, 9, 9));
  const result = output("CIVignette", { inputImage: image, inputIntensity: 0.5 });
  expect(pixel(result, 4, 4)).toEqual([1, 1, 1, 1]);
  // The middle of the corner pixel is 8/9 of the way out: 1 - 0.5 * 64/81.
  expect(pixel(result)).toEqual([0.6049, 0.6049, 0.6049, 1]);
  expect(pixel(output("CIVignette", { inputImage: image }))).toEqual([1, 1, 1, 1]);
});

test("generators have no end and gradients run between their points", () => {
  expect(output("CIConstantColorGenerator").extent).toEqual(EVERYWHERE);
  const line = output("CILinearGradient", {
    inputPoint0: [0, 0],
    inputPoint1: [10, 0],
    inputColor0: [1, 0, 0, 1],
    inputColor1: [0, 0, 0, 0],
  });
  expect(pixel(line, 2, 7)).toEqual([0.75, 0, 0, 0.75]);
  expect(pixel(line, -5)).toEqual([1, 0, 0, 1]);
  expect(pixel(line, 50)).toEqual([0, 0, 0, 0]);
  const ring = output("CIRadialGradient", {
    inputCenter: [0.5, 0.5],
    inputRadius0: 2,
    inputRadius1: 6,
  });
  expect([1, 4, 9].map((x) => pixel(ring, x)[0])).toEqual([1, 0.5, 0]);
  const spot = output("CIGaussianGradient", { inputCenter: [0.5, 0.5], inputRadius: 10 });
  expect(pixel(spot)).toEqual([1, 1, 1, 1]);
  expect(pixel(spot, 10)).toEqual([0, 0, 0, 0]);
  const board = output("CICheckerboardGenerator", { inputCenter: [0, 0], inputWidth: 2 });
  expect([0, 1, 2, 3, 4].map((x) => pixel(board, x)[0])).toEqual([1, 1, 0, 0, 1]);
  expect([-1, 0].map((y) => pixel(board, 0, y)[0])).toEqual([0, 1]);
  const stripes = output("CIStripesGenerator", { inputCenter: [1, 0], inputWidth: 1 });
  expect([0, 1, 2, 3].map((x) => pixel(stripes, x, 9)[0])).toEqual([0, 1, 0, 1]);
});

test("geometry filters", () => {
  const image = cropPicture(solid([0, 1, 0, 1]), areaOf(0, 0, 100, 50));
  const extent = (name: string, given: Given) =>
    output(name, { inputImage: image, ...given }).extent;
  expect(extent("CICrop", { inputRectangle: [10, 20, 30, 40] })).toEqual(areaOf(10, 20, 30, 30));
  expect(extent("CIAffineTransform", { inputTransform: [2, 0, 0, 3, 5, 0] })).toEqual(
    areaOf(5, 0, 200, 150),
  );
  expect(extent("CILanczosScaleTransform", { inputScale: 0.5, inputAspectRatio: 0.5 })).toEqual(
    areaOf(0, 0, 25, 25),
  );
});
