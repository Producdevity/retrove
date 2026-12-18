import { expect, test } from "vite-plus/test";
import { trimPolylines } from "./shape-trim";

const across = {
  points: [
    [0, 0],
    [10, 0],
    [20, 0],
  ] as [number, number][],
  closed: false,
};
const square = {
  points: [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ] as [number, number][],
  closed: true,
};

test("trimming keeps the part of the path between the two length fractions", () => {
  expect(trimPolylines([across], 0, 0.5)).toEqual([
    {
      points: [
        [0, 0],
        [10, 0],
      ],
      closed: false,
    },
  ]);
  expect(trimPolylines([across], 0.25, 0.75)).toEqual([
    {
      points: [
        [5, 0],
        [10, 0],
        [15, 0],
      ],
      closed: false,
    },
  ]);
  expect(trimPolylines([across], 0, 1)).toEqual([across]);
  expect(trimPolylines([across], 0.6, 0.6)).toEqual([]);
});

test("trimming counts the closing edge of a closed contour and measures all contours together", () => {
  const [half] = trimPolylines([square], 0, 0.5);
  expect(half?.closed).toBe(false);
  expect(half?.points.at(-1)).toEqual([10, 10]);
  const [wrap] = trimPolylines([square], 0.75, 1);
  expect(wrap?.points).toEqual([
    [0, 10],
    [0, 0],
  ]);
  const [first, second] = trimPolylines([across, square], 0.25, 1);
  expect(first?.points[0]).toEqual([15, 0]);
  expect(second).toEqual(square);
});
