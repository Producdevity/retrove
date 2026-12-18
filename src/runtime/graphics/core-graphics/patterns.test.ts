import { describe, expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { read32 } from "../../memory/guest-memory";
import { componentColor } from "./context-drawing";
import { drawPath } from "./context-raster";
import { patternImports } from "./patterns";
import { FakeCanvas, installPath2D, quartzKit, raster } from "./quartz-test-kit";
import { contextObject } from "./quartz-objects";

const f = floatBits;
const RGB = 3;
const HEIGHT = 100;

function setup() {
  installPath2D();
  const kit = quartzKit();
  const { objects } = kit;
  const canvas = new FakeCanvas(100, HEIGHT);
  canvas.setTransform(1, 0, 0, -1, 0, HEIGHT);
  const context = objects.add(contextObject(raster(canvas)));
  const cells: FakeCanvas[] = [];
  const drawn: { context: number; fill: unknown; transform: unknown }[] = [];
  const released: number[] = [];
  const draw = kit.functionAddress(([info = 0, pointer = 0]) => {
    const cell = objects.canvas(pointer);
    drawn.push({ context: info, fill: cell?.fillStyle, transform: cell?.getTransform() });
  });
  const release = kit.functionAddress(([info = 0]) => void released.push(info));
  const rgb = objects.add({ kind: "space", components: RGB });
  const patternSpace = objects.add({ kind: "space", components: RGB, model: "pattern", base: rgb });
  const patterns = patternImports({
    ...kit.memory,
    context: (pointer) => objects.context(pointer),
    createCell: (width, height) => {
      const cell = new FakeCanvas(width, height);
      cells.push(cell);
      return raster(cell);
    },
    addContext: (cell) => objects.add(contextObject(cell)),
    release: (pointer) => objects.release(pointer),
    floats: (address, count) => objects.floats(address, count),
    readWord: (address) => read32(kit.cpu, address),
    components: (space) => objects.space(space)?.components,
    baseOf: (space) => objects.space(space)?.base,
    color: (_space, values) => componentColor(values),
    patternColor: () => undefined,
    callGuest: kit.callGuest,
  });
  objects.tables.push(patterns.patterns);
  const create = (colored: boolean, width = 10, step = 10) =>
    Number(
      patterns.imports._CGPatternCreate?.(
        kit.args(
          0x55,
          ...[0, 0, width, width].map(f),
          ...[1, 0, 0, 1, 0, 0].map(f),
          f(step),
          f(step),
          0,
          colored ? 1 : 0,
          kit.words(0, draw, release),
        ),
      ),
    );
  const fill = () => {
    const object = objects.context(context);
    if (object) drawPath(object, 0);
  };
  return {
    kit,
    canvas,
    context,
    cells,
    drawn,
    released,
    patterns,
    patternSpace,
    create,
    fill,
    objects,
  };
}

describe("CGPattern", () => {
  test("a colored pattern is drawn once into a cell the size of its step", async () => {
    const { kit, context, cells, drawn, patterns, create } = setup();
    const pattern = create(true);
    expect(pattern).not.toBe(0);
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, pattern, kit.floatArray(1)),
    );
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, pattern, kit.floatArray(1)),
    );
    expect(cells).toHaveLength(1);
    expect(cells[0]?.canvas).toEqual({ width: 10, height: 10 });
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.context).toBe(0x55);
  });
  test("the fill repeats the cell anchored at the pattern origin", async () => {
    const { kit, canvas, context, cells, patterns, create, fill } = setup();
    const pattern = create(true);
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, pattern, kit.floatArray(1)),
    );
    expect(cells[0]?.patterns).toHaveLength(1);
    fill();
    expect(canvas.fills).toHaveLength(1);
    expect(canvas.fills[0]?.style).toBe(canvas.fillStyle);
    // Cell pixel (0, 0) is the top of the cell at user y = 10, as a y-up context sees it.
    expect(cells[0]?.patterns[0]?.transforms).toEqual([{ a: 1, b: 0, c: 0, d: -1, e: 0, f: 10 }]);
  });
  test("the pattern phase translates the cells in default user space", async () => {
    const { kit, context, cells, patterns, create, fill } = setup();
    const pattern = create(true);
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, pattern, kit.floatArray(1)),
    );
    patterns.imports._CGContextSetPatternPhase?.(kit.args(context, f(3), f(4)));
    fill();
    expect(cells[0]?.patterns[0]?.transforms).toEqual([{ a: 1, b: 0, c: 0, d: -1, e: 3, f: 14 }]);
  });
  test("a scaled context draws a finer cell and keeps the pattern size", async () => {
    const { kit, objects, canvas, context, cells, patterns, create } = setup();
    canvas.setTransform(2, 0, 0, -2, 0, HEIGHT);
    const scaled = objects.add(contextObject(raster(canvas)));
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(scaled, create(true), kit.floatArray(1)),
    );
    expect(cells[0]?.canvas).toEqual({ width: 20, height: 20 });
    expect(context).not.toBe(scaled);
  });
  test("an uncolored pattern is drawn in the color set with it", async () => {
    const { kit, objects, context, drawn, patterns, patternSpace, create } = setup();
    const object = objects.context(context);
    if (object) object.fillSpace = patternSpace;
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, create(false), kit.floatArray(1, 0, 0, 0.5)),
    );
    expect(drawn[0]?.fill).toBe("rgba(255,0,0,0.5)");
  });
  test("overlapping bounds draw the cell once per overlapping neighbour", async () => {
    const { kit, context, drawn, patterns, create } = setup();
    await patterns.imports._CGContextSetFillPattern?.(
      kit.args(context, create(true, 15, 10), kit.floatArray(1)),
    );
    expect(drawn).toHaveLength(4);
  });
  test("rejects patterns without a callback or a step", () => {
    const { kit, patterns } = setup();
    const create = (step: number, callbacks: number) =>
      patterns.imports._CGPatternCreate?.(
        kit.args(0, 0, 0, f(1), f(1), f(1), 0, 0, f(1), 0, 0, f(step), f(step), 0, 1, callbacks),
      );
    expect(create(10, kit.words(0, 0, 0))).toBe(0);
    expect(create(0, kit.words(0, 1, 0))).toBe(0);
  });
  test("releaseInfo runs when the pattern is released", async () => {
    const { patterns, create, released } = setup();
    const pattern = create(true);
    await patterns.imports._CGPatternRelease?.(() => pattern);
    expect(released).toEqual([0x55]);
  });
});
