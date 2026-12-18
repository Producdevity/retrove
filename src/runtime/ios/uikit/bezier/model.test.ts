import { expect, test } from "vite-plus/test";
import { arc, cornerRectangle, RectCorner, reversed, transformed } from "./model";

test("an arc without a current point starts the path with a move", () => {
  const [first, second] = arc([], [0, 0], 10, 0, Math.PI, false);
  expect(first).toEqual({ op: "move", to: [10, 0] });
  expect(second?.op).toBe("curve");
});

test("an arc after a point continues with a line to its start", () => {
  const [first] = arc([{ op: "move", to: [0, 0] }], [0, 0], 10, 0, Math.PI, false);
  expect(first).toEqual({ op: "line", to: [10, 0] });
});

test("only the masked corners are rounded", () => {
  const segments = cornerRectangle([0, 0, 20, 20], RectCorner.TopLeft, [5, 5]);
  expect(segments.filter((segment) => segment.op === "curve")).toHaveLength(1);
  expect(segments[0]).toEqual({ op: "move", to: [5, 0] });
});

test("corner radii are clamped to half a side", () => {
  const [start] = cornerRectangle([0, 0, 10, 10], RectCorner.TopLeft, [50, 50]);
  expect(start).toEqual({ op: "move", to: [5, 0] });
});

test("a transform maps every point", () => {
  expect(transformed([{ op: "line", to: [1, 2] }], [2, 0, 0, 2, 10, 20])).toEqual([
    { op: "line", to: [12, 24] },
  ]);
});

test("reversing a path runs each subpath backwards", () => {
  const reverse = reversed([
    { op: "move", to: [0, 0] },
    { op: "line", to: [10, 0] },
    { op: "curve", first: [12, 2], second: [12, 8], to: [10, 10] },
  ]);
  expect(reverse).toEqual([
    { op: "move", to: [10, 10] },
    { op: "curve", first: [12, 8], second: [12, 2], to: [10, 0] },
    { op: "line", to: [0, 0] },
  ]);
});
