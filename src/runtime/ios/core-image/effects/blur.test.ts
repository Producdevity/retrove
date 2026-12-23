import { expect, test } from "vite-plus/test";
import { areaOf, EVERYWHERE, type Area } from "../image/area";
import type { Picture } from "../image/raster";
import { dot, output, pixel, PIXEL } from "./test-host";

/** White on the right of `x` = 0, without end. */
const edge: Picture = {
  extent: EVERYWHERE,
  render: (area: Area) => {
    const width = area.right - area.left,
      height = area.top - area.bottom;
    const data = Float32Array.from({ length: width * height * 4 }, (_, at) =>
      at % 4 === 3 || area.left + (Math.floor(at / 4) % width) >= 0 ? 1 : 0,
    );
    return { area, width, height, data };
  },
};
/** The normal distribution's integral up to `x`, by summing. */
const normal = (x: number) => {
  let sum = 0;
  for (let at = -8; at < x; at += 1e-3) sum += Math.exp(-(at * at) / 2) * 1e-3;
  return sum / Math.sqrt(2 * Math.PI);
};

test("a blurred edge follows the integral of a Gaussian of that radius", () => {
  for (const radius of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 10, 25]) {
    const { data } = output("CIGaussianBlur", { inputImage: edge, inputRadius: radius }).render(
      areaOf(-60, 0, 120, 1),
    );
    for (let x = -60; x < 60; x++)
      expect(Math.abs((data[(x + 60) * 4] ?? 0) - normal((x + 0.5) / radius))).toBeLessThan(0.01);
  }
});

test("a blur grows the extent by three radii and keeps the sum of the pixels", () => {
  const blur = output("CIGaussianBlur", { inputImage: dot(1, 0.5, 0, 1), inputRadius: 4 });
  expect(blur.extent).toEqual(areaOf(-12, -12, 25, 25));
  const { data } = blur.render(blur.extent);
  const sums = [0, 0, 0, 0];
  data.forEach((value, at) => (sums[at % 4] = (sums[at % 4] ?? 0) + value));
  expect(sums[0]).toBeCloseTo(1, 2);
  expect(sums[1]).toBeCloseTo(0.5, 2);
  // The same wherever it is cut.
  const part = blur.render(areaOf(-3, 2, 4, 1)).data;
  const from = ((2 + 12) * 25 + 9) * 4;
  part.forEach((value, at) => expect(value).toBeCloseTo(data[from + at] ?? 0, 5));
  const still = output("CIGaussianBlur", { inputImage: dot(1, 0, 0, 1), inputRadius: 0 });
  expect(still.extent).toEqual(PIXEL);
});

test("a clamped image blurs without fading at its edges", () => {
  const image = output("CIAffineClamp", { inputImage: dot(0.2, 0.4, 0.6, 1) });
  expect(pixel(output("CIGaussianBlur", { inputImage: image }))).toEqual([0.2, 0.4, 0.6, 1]);
});

test("sharpening raises contrast at an edge and leaves flat parts alone", () => {
  const gray = output("CIColorControls", { inputImage: edge, inputContrast: 0.5 });
  for (const name of ["CIUnsharpMask", "CISharpenLuminance"]) {
    const { data } = output(name, { inputImage: gray }).render(areaOf(-20, 0, 40, 1));
    expect(data[0], name).toBeCloseTo(0.25, 4);
    expect(data[19 * 4], name).toBeLessThan(0.24);
    expect(data[20 * 4], name).toBeGreaterThan(0.76);
    expect(data[39 * 4], name).toBeCloseTo(0.75, 4);
  }
});
