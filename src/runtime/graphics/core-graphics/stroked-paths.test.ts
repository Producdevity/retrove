import { describe, expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { dashPolylines } from "./path-dash";
import { flattenPath } from "./path-flatten";
import { pathContains } from "./path-hit";
import type { LineCap, LineJoin } from "./path-stroke";
import { QuartzTable } from "./quartz-table";
import { FakeCanvas, installPath2D, quartzKit, raster } from "./quartz-test-kit";
import { contextObject } from "./quartz-objects";
import type { Segment } from "./paths";
import { strokedPathImports, strokedSegments } from "./stroked-paths";
import { trackedPath } from "./tracked-path";

const f = floatBits;
const line: Segment[] = [
  { op: "move", to: [0, 0] },
  { op: "line", to: [10, 0] },
];
const corner: Segment[] = [...line, { op: "line", to: [10, 10] }];
const style = (cap: LineCap = "butt", join: LineJoin = "miter", miterLimit = 10) => ({
  width: 2,
  cap,
  join,
  miterLimit,
});
const covers = (segments: readonly Segment[], x: number, y: number) =>
  pathContains(segments, [x, y], false);
const bounds = (segments: readonly Segment[]) => {
  const points = segments.flatMap((segment) => ("to" in segment ? [segment.to] : []));
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

describe("stroked outlines", () => {
  test("a butt-capped line is a rectangle as wide as the line", () => {
    const outline = strokedSegments(line, style());
    expect(bounds(outline)).toEqual([0, -1, 10, 1]);
    expect(covers(outline, 5, 0.9)).toBe(true);
    expect(covers(outline, -0.1, 0)).toBe(false);
    expect(covers(outline, 10.1, 0)).toBe(false);
  });
  test("a square cap extends the line by half its width", () => {
    const outline = strokedSegments(line, style("square"));
    expect(bounds(outline)).toEqual([-1, -1, 11, 1]);
    expect(covers(outline, -0.9, 0.9)).toBe(true);
    expect(covers(outline, -1.1, 0)).toBe(false);
  });
  test("a round cap ends in a half circle", () => {
    const outline = strokedSegments(line, style("round"));
    const [left, , right] = bounds(outline);
    expect(left).toBeCloseTo(-1);
    expect(right).toBeCloseTo(11);
    expect(covers(outline, -0.9, 0)).toBe(true);
    expect(covers(outline, -0.8, 0.8)).toBe(false);
  });
  test("a miter join fills the outside of a right angle up to its tip", () => {
    const outline = strokedSegments(corner, style());
    expect(covers(outline, 10.9, -0.9)).toBe(true);
    expect(covers(outline, 9.5, 0.5)).toBe(true);
    expect(covers(outline, 11.1, -1.1)).toBe(false);
  });
  test("a miter beyond the limit falls back to a bevel", () => {
    const outline = strokedSegments(corner, style("butt", "miter", 1.2));
    expect(covers(outline, 10.9, -0.9)).toBe(false);
    expect(covers(outline, 10.4, -0.4)).toBe(true);
  });
  test("a bevel join cuts the corner", () => {
    const outline = strokedSegments(corner, style("butt", "bevel"));
    expect(covers(outline, 10.9, -0.9)).toBe(false);
    expect(covers(outline, 10.4, -0.4)).toBe(true);
  });
  test("a round join is a disc around the vertex", () => {
    const outline = strokedSegments(corner, style("butt", "round"));
    expect(covers(outline, 10.6, -0.6)).toBe(true);
    expect(covers(outline, 10.9, -0.9)).toBe(false);
  });
  test("closed subpaths join at the start and have no caps", () => {
    const square: Segment[] = [
      { op: "move", to: [0, 0] },
      { op: "line", to: [10, 0] },
      { op: "line", to: [10, 10] },
      { op: "line", to: [0, 10] },
      { op: "close" },
    ];
    const outline = strokedSegments(square, style("square"));
    expect(bounds(outline)).toEqual([-1, -1, 11, 11]);
    expect(covers(outline, 5, 5)).toBe(false);
    expect(covers(outline, -0.9, -0.9)).toBe(true);
  });
  test("curves are flattened before they are stroked", () => {
    const arc: Segment[] = [
      { op: "move", to: [0, 0] },
      { op: "curve", first: [0, 10], second: [10, 10], to: [10, 0] },
    ];
    const outline = strokedSegments(arc, style());
    expect(covers(outline, 5, 7.5)).toBe(true);
    expect(covers(outline, 5, 3)).toBe(false);
  });
  test("a zero-length subpath paints a dot only with a round or square cap", () => {
    const dot: Segment[] = [
      { op: "move", to: [4, 4] },
      { op: "line", to: [4, 4] },
    ];
    expect(strokedSegments(dot, style())).toEqual([]);
    expect(covers(strokedSegments(dot, style("round")), 4.5, 4)).toBe(true);
    expect(covers(strokedSegments(dot, style("square")), 4.9, 4.9)).toBe(true);
  });
  test("a zero width paints nothing", () => {
    expect(strokedSegments(line, { ...style(), width: 0 })).toEqual([]);
  });
});

describe("dashing", () => {
  const count = (lengths: number[], phase: number, segments = line) =>
    dashPolylines(flattenPath(segments), lengths, phase);
  test("splits a line at every dash and gap", () => {
    const dashes = count([2, 2], 0);
    expect(dashes.map(({ points }) => points.map(([x]) => x))).toEqual([
      [0, 2],
      [4, 6],
      [8, 10],
    ]);
  });
  test("the phase moves the start of the pattern", () => {
    expect(count([2, 2], 1).map(({ points }) => points.map(([x]) => x))).toEqual([
      [0, 1],
      [3, 5],
      [7, 9],
    ]);
  });
  test("an odd pattern alternates dash and gap as it repeats", () => {
    expect(count([3], 0).map(({ points }) => points.map(([x]) => x))).toEqual([
      [0, 3],
      [6, 9],
    ]);
  });
  test("dashes follow corners", () => {
    const [dash] = count([15, 5], 0, corner);
    expect(dash?.points).toEqual([
      [0, 0],
      [10, 0],
      [10, 5],
    ]);
  });
  test("the last dash of a closed ring continues into the first", () => {
    const square: Segment[] = [
      { op: "move", to: [0, 0] },
      { op: "line", to: [10, 0] },
      { op: "line", to: [10, 10] },
      { op: "line", to: [0, 10] },
      { op: "close" },
    ];
    expect(count([25, 5], 0, square)).toHaveLength(1);
  });
  test("a pattern with a negative length or no length leaves the line solid", () => {
    expect(count([0, 0], 0)).toHaveLength(1);
    expect(count([2, -1], 0)).toHaveLength(1);
  });
  test("a zero-length dash leaves a dot for the caps", () => {
    expect(count([0, 5], 0)).toHaveLength(2);
  });
});

function setup() {
  installPath2D();
  const kit = quartzKit();
  const paths = new QuartzTable<Segment[]>(kit.memory);
  const canvas = new FakeCanvas();
  const context = kit.objects.add(contextObject(raster(canvas)));
  const imports = strokedPathImports({
    floats: (address, count) => kit.objects.floats(address, count),
    paths,
    context: (pointer) => kit.objects.context(pointer),
    path: (pointer) => trackedPath(kit.objects, pointer),
    bounds: (...box) => void box,
  });
  return { kit, paths, canvas, context, imports };
}

describe("CGPath stroking imports", () => {
  test("CGPathCreateCopyByStrokingPath returns the outline in the transformed space", () => {
    const { kit, paths, imports } = setup();
    const source = paths.add([...line]);
    const scale = kit.floatArray(2, 0, 0, 2, 0, 0);
    const copy = Number(
      imports._CGPathCreateCopyByStrokingPath?.(kit.args(source, scale, f(2), 0, 0, f(10))),
    );
    const outline = paths.get(copy) ?? [];
    expect(bounds(outline)).toEqual([0, -2, 20, 2]);
    expect(imports._CGPathCreateCopyByStrokingPath?.(kit.args(0, 0, f(2), 0, 0, f(10)))).toBe(0);
  });
  test("CGPathCreateCopyByDashingPath splits the path into dash subpaths", () => {
    const { kit, paths, imports } = setup();
    const source = paths.add([...line]);
    const copy = Number(
      imports._CGPathCreateCopyByDashingPath?.(kit.args(source, 0, f(0), kit.floatArray(2, 2), 2)),
    );
    expect((paths.get(copy) ?? []).filter((segment) => segment.op === "move")).toHaveLength(3);
  });
  test("CGContextReplacePathWithStrokedPath rebuilds the current path from the line state", () => {
    const { canvas, context, imports, kit } = setup();
    canvas.lineWidth = 4;
    canvas.lineCap = "square";
    const tracked = trackedPath(kit.objects, context);
    tracked?.moveTo(0, 0);
    tracked?.lineTo(10, 0);
    imports._CGContextReplacePathWithStrokedPath?.(kit.args(context));
    const object = kit.objects.context(context);
    expect(bounds(object?.path ?? [])).toEqual([-2, -2, 12, 2]);
    expect(canvas.pathOps.at(-1)).toBe("Z");
  });
});
