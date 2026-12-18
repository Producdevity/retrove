import { describe, expect, test } from "vite-plus/test";
import { floatBits, floatFromBits } from "../../ios/abi/scalars";
import { read32 } from "../../memory/guest-memory";
import { functionImports } from "./cg-function";
import { componentColor } from "./context-drawing";
import { FakeCanvas, installPath2D, quartzKit, raster } from "./quartz-test-kit";
import { contextObject } from "./quartz-objects";
import { shadingImports } from "./shading";

const RGB = 3;
const GRADIENT_STOPS = 65;

/** A function from [0, 1] to red-to-blue RGB, evaluated through a guest callback. */
function setup() {
  installPath2D();
  const kit = quartzKit();
  const { objects } = kit;
  const space = objects.add({ kind: "space", components: RGB });
  const evaluated: number[] = [];
  const evaluate = kit.functionAddress(([, input = 0, output = 0]) => {
    const t = floatFromBits(read32(kit.cpu, input));
    evaluated.push(t);
    [1 - t, 0, t].forEach((value, index) =>
      kit.cpu.write(output + index * 4, new Uint8Array(new Float32Array([value]).buffer)),
    );
  });
  const released: number[] = [];
  const release = kit.functionAddress(([info = 0]) => void released.push(info));
  const functions = functionImports(
    {
      ...kit.memory,
      floats: (address, count) => objects.floats(address, count),
      write: (address, bytes) => kit.cpu.write(address, bytes),
      callGuest: kit.callGuest,
    },
    (address) => read32(kit.cpu, address),
  );
  const canvas = new FakeCanvas();
  const context = objects.add(contextObject(raster(canvas)));
  const shadings = shadingImports({
    ...kit.memory,
    functionOf: (pointer) => functions.functions.get(pointer),
    evaluate: functions.evaluate,
    components: (pointer) => objects.space(pointer)?.components,
    color: (_space, values) => componentColor(values),
    retain: (pointer) => objects.retain(pointer),
    release: (pointer) => objects.release(pointer),
    paint: (pointer, draw) => void objects.paint(pointer, draw),
  });
  objects.tables.push(functions.functions, shadings.shadings);
  const createFunction = (outputs = RGB) =>
    functions.imports._CGFunctionCreate?.(
      kit.args(
        0x77,
        1,
        kit.floatArray(0, 1),
        outputs,
        kit.floatArray(0, 1, 0, 1, 0, 1),
        kit.words(1, evaluate, release),
      ),
    );
  return { kit, space, canvas, context, shadings, functions, createFunction, evaluated, released };
}
const f = floatBits;

describe("CGFunction", () => {
  test("rejects missing callbacks and dimensions", () => {
    const { functions, kit } = setup();
    const create = functions.imports._CGFunctionCreate;
    expect(create?.(kit.args(0, 1, kit.floatArray(0, 1), 3, 0, 0))).toBe(0);
    expect(create?.(kit.args(0, 0, kit.floatArray(0, 1), 3, 0, kit.words(1, 1, 0)))).toBe(0);
  });
  test("evaluates through the guest and clamps to its domain", async () => {
    const { functions, createFunction } = setup();
    const pointer = Number(createFunction());
    expect(pointer).not.toBe(0);
    expect(await functions.evaluate(pointer, [0.25])).toEqual([0.75, 0, 0.25]);
    expect(await functions.evaluate(pointer, [4])).toEqual([0, 0, 1]);
  });
  test("calls releaseInfo when the last reference goes", async () => {
    const { functions, createFunction, released } = setup();
    const pointer = Number(createFunction());
    functions.imports._CGFunctionRetain?.(() => pointer);
    await functions.imports._CGFunctionRelease?.(() => pointer);
    expect(released).toEqual([]);
    await functions.imports._CGFunctionRelease?.(() => pointer);
    expect(released).toEqual([0x77]);
  });
});

describe("CGShading", () => {
  test("an axial shading samples the guest function into gradient stops", async () => {
    const { kit, space, canvas, context, shadings, createFunction, evaluated } = setup();
    const fn = Number(createFunction());
    const shading = Number(
      shadings.imports._CGShadingCreateAxial?.(kit.args(space, f(0), f(0), f(10), f(0), fn, 1, 1)),
    );
    expect(shading).not.toBe(0);
    await shadings.imports._CGContextDrawShading?.(kit.args(context, shading));
    const [gradient] = canvas.gradients;
    expect(gradient?.args).toEqual([0, 0, 10, 0]);
    expect(gradient?.stops).toHaveLength(GRADIENT_STOPS);
    expect(gradient?.stops[0]).toEqual([0, "rgba(255,0,0,1)"]);
    expect(gradient?.stops[32]).toEqual([0.5, "rgba(127.5,0,127.5,1)"]);
    expect(gradient?.stops[64]).toEqual([1, "rgba(0,0,255,1)"]);
    expect(canvas.fills).toHaveLength(1);
    await shadings.imports._CGContextDrawShading?.(kit.args(context, shading));
    expect(evaluated).toHaveLength(GRADIENT_STOPS);
  });
  test("extending the ends widens the painted band", async () => {
    const { kit, space, canvas, context, shadings, createFunction } = setup();
    const fn = Number(createFunction());
    const draw = async (start: number, end: number) => {
      const shading = Number(
        shadings.imports._CGShadingCreateAxial?.(
          kit.args(space, f(0), f(0), f(10), f(0), fn, start, end),
        ),
      );
      await shadings.imports._CGContextDrawShading?.(kit.args(context, shading));
    };
    await draw(0, 0);
    await draw(1, 1);
    expect(canvas.fills).toHaveLength(2);
  });
  test("a radial shading creates a radial gradient between the circles", async () => {
    const { kit, space, canvas, context, shadings, createFunction } = setup();
    const fn = Number(createFunction());
    const shading = Number(
      shadings.imports._CGShadingCreateRadial?.(
        kit.args(space, f(1), f(2), f(0), f(3), f(4), f(5), fn, 0, 1),
      ),
    );
    await shadings.imports._CGContextDrawShading?.(kit.args(context, shading));
    expect(canvas.gradients[0]?.args).toEqual([1, 2, 0, 3, 4, 5]);
  });
  test("refuses a function whose outputs do not match the color space", () => {
    const { kit, space, shadings, createFunction } = setup();
    const fn = Number(createFunction(2));
    expect(
      shadings.imports._CGShadingCreateAxial?.(kit.args(space, f(0), f(0), f(1), f(0), fn, 0, 0)),
    ).toBe(0);
  });
});
