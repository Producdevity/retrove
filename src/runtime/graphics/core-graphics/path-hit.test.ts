import { expect, test } from "vite-plus/test";
import { pathContains } from "./path-hit";
import type { Segment } from "./paths";

const square = (from: number, to: number): Segment[] => [
  { op: "move", to: [from, from] },
  { op: "line", to: [to, from] },
  { op: "line", to: [to, to] },
  { op: "line", to: [from, to] },
];

test("a nested subpath is a hole only under the even-odd rule", () => {
  const nested: Segment[] = [...square(0, 10), { op: "close" }, ...square(3, 7)];
  expect(pathContains(nested, [5, 5], false)).toBe(true);
  expect(pathContains(nested, [5, 5], true)).toBe(false);
  expect(pathContains(nested, [1, 5], true)).toBe(true);
  expect(pathContains(nested, [11, 5], false)).toBe(false);
  expect(pathContains([], [0, 0], false)).toBe(false);
});

test("curves and rounded corners bound the filled area", () => {
  const dome: Segment[] = [
    { op: "move", to: [0, 0] },
    { op: "quad", control: [5, 10], to: [10, 0] },
  ];
  expect(pathContains(dome, [5, 4.9], false)).toBe(true);
  expect(pathContains(dome, [5, 5.1], false)).toBe(false);
  const rounded: Segment[] = [
    { op: "move", to: [0, 0] },
    { op: "arcTo", from: [10, 0], to: [10, 10], radius: 10 },
    { op: "line", to: [0, 10] },
  ];
  expect(pathContains(rounded, [7, 3.1], false)).toBe(true);
  expect(pathContains(rounded, [9, 1], false)).toBe(false);
});
