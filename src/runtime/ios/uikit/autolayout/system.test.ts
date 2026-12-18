import { expect, test } from "vite-plus/test";
import { Attribute, Priority, type AttributeValue } from "./attributes";
import { Relation } from "./lp";
import { solveSystem, type SystemConstraint, type SystemView } from "./system";

const ROOT = 1,
  A = 2,
  B = 3;
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
});
const root: SystemView = {
  id: ROOT,
  parent: 0,
  pinned: true,
  box: box(0, 0, 320, 480),
  intrinsic: [-1, -1],
  hugging: [250, 250],
  compression: [750, 750],
};
const view = (id: number, extra: Partial<SystemView> = {}): SystemView => ({
  id,
  parent: ROOT,
  pinned: false,
  box: box(0, 0, 0, 0),
  intrinsic: [-1, -1],
  hugging: [250, 250],
  compression: [750, 750],
  ...extra,
});
function link(
  first: number,
  firstAttribute: AttributeValue,
  second: number,
  secondAttribute: AttributeValue,
  constant = 0,
  extra: Partial<SystemConstraint> = {},
): SystemConstraint {
  return {
    first,
    firstAttribute,
    relation: Relation.Equal,
    second,
    secondAttribute,
    multiplier: 1,
    constant,
    priority: Priority.Required,
    ...extra,
  };
}

test("edges pinned to the container size a view", () => {
  const result = solveSystem(
    ROOT,
    [root, view(A)],
    [
      link(A, Attribute.Leading, ROOT, Attribute.Leading, 8),
      link(ROOT, Attribute.Trailing, A, Attribute.Trailing, 8),
      link(A, Attribute.Top, ROOT, Attribute.Top, 20),
      link(A, Attribute.Height, 0, Attribute.None, 44),
    ],
  );
  expect(result.get(A)).toMatchObject({ left: 8, top: 20, width: 304, height: 44 });
});

test("a ratio and a centre place two views side by side", () => {
  const result = solveSystem(
    ROOT,
    [root, view(A), view(B)],
    [
      link(A, Attribute.Width, ROOT, Attribute.Width, 0, { multiplier: 0.25 }),
      link(B, Attribute.Width, A, Attribute.Width),
      link(A, Attribute.Height, 0, Attribute.None, 10),
      link(B, Attribute.Height, A, Attribute.Height),
      link(A, Attribute.CenterX, ROOT, Attribute.CenterX, -100),
      link(B, Attribute.Leading, A, Attribute.Trailing, 20),
      link(A, Attribute.CenterY, ROOT, Attribute.CenterY),
      link(B, Attribute.CenterY, A, Attribute.CenterY),
    ],
  );
  expect(result.get(A)).toMatchObject({ left: 20, width: 80, top: 235, height: 10 });
  expect(result.get(B)).toMatchObject({ left: 120, width: 80, top: 235 });
});

test("intrinsic size fills an unconstrained width, and hugging yields to a stretch", () => {
  const label = view(A, { intrinsic: [60, 20] });
  const loose = solveSystem(
    ROOT,
    [root, label],
    [link(A, Attribute.Leading, ROOT, Attribute.Leading, 5)],
  );
  expect(loose.get(A)?.width).toBeCloseTo(60);
  const stretched = solveSystem(
    ROOT,
    [root, label],
    [
      link(A, Attribute.Leading, ROOT, Attribute.Leading, 5),
      link(ROOT, Attribute.Trailing, A, Attribute.Trailing, 5),
    ],
  );
  expect(stretched.get(A)?.width).toBeCloseTo(310);
  const resisting = solveSystem(
    ROOT,
    [root, view(A, { intrinsic: [60, 20], hugging: [1000, 250] })],
    [
      link(A, Attribute.Leading, ROOT, Attribute.Leading, 5),
      link(ROOT, Attribute.Trailing, A, Attribute.Trailing, 5, { priority: Priority.DefaultHigh }),
    ],
  );
  expect(resisting.get(A)?.width).toBeCloseTo(60);
});

test("a weaker constraint gives way to a stronger one", () => {
  const result = solveSystem(
    ROOT,
    [root, view(A)],
    [
      link(A, Attribute.Width, 0, Attribute.None, 100, { priority: Priority.DefaultLow }),
      link(A, Attribute.Width, 0, Attribute.None, 150, { priority: Priority.DefaultHigh }),
    ],
  );
  expect(result.get(A)?.width).toBeCloseTo(150);
});

test("a view that keeps its autoresizing frame stays put", () => {
  const result = solveSystem(
    ROOT,
    [root, view(A, { pinned: true, box: box(10, 10, 50, 50) }), view(B)],
    [link(B, Attribute.Leading, A, Attribute.Trailing, 4)],
  );
  expect(result.get(A)).toMatchObject({ left: 10, width: 50 });
  expect(result.get(B)?.left).toBeCloseTo(64);
});

test("fitting sizes the container to its content, compressed or expanded", () => {
  const constraints = [
    link(A, Attribute.Leading, ROOT, Attribute.Leading, 10),
    link(ROOT, Attribute.Trailing, A, Attribute.Trailing, 10),
    link(A, Attribute.Height, 0, Attribute.None, 30),
    link(A, Attribute.Top, ROOT, Attribute.Top, 5),
    link(ROOT, Attribute.Bottom, A, Attribute.Bottom, 5),
  ];
  const views = [view(ROOT, { pinned: true }), view(A, { intrinsic: [100, -1] })];
  const compressed = solveSystem(ROOT, views, constraints, { width: 0, height: 0 });
  expect(compressed.get(ROOT)).toMatchObject({ width: 120, height: 40 });
  const expanded = solveSystem(ROOT, views, constraints, { width: 10000, height: 10000 });
  expect(expanded.get(ROOT)?.width).toBeCloseTo(120);
  const loose = [
    view(ROOT, { pinned: true }),
    view(A, { intrinsic: [100, -1], hugging: [10, 10] }),
  ];
  const stretched = solveSystem(ROOT, loose, constraints, { width: 10000, height: 10000 });
  expect(stretched.get(ROOT)?.width).toBeCloseTo(10000);
});
