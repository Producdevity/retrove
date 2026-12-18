import { describe, expect, test } from "vite-plus/test";
import { colorSpaceImports } from "./color-space";
import { cmykToRgba } from "./cmyk";
import { imageExtraImports } from "./image-extras";
import { quartzKit } from "./quartz-test-kit";

function setup() {
  const kit = quartzKit();
  const { objects } = kit;
  const imports = imageExtraImports(objects, {
    bytes: () => undefined,
    allocate: () => 0,
    free: () => undefined,
  });
  const spaces = colorSpaceImports({
    components: (pointer) => objects.space(pointer)?.components,
    model: (pointer) => objects.space(pointer)?.model,
  });
  return { kit, imports, spaces };
}

describe("DeviceCMYK", () => {
  test("converts by subtracting each ink and the key from white", () => {
    expect(cmykToRgba([0, 0, 0, 0])).toEqual([1, 1, 1, 1]);
    expect(cmykToRgba([0, 0, 0, 1])).toEqual([0, 0, 0, 1]);
    expect(cmykToRgba([1, 0, 0, 0, 0.5])).toEqual([0, 1, 1, 0.5]);
    expect(cmykToRgba([0.5, 0.5, 0.5, 0.5])).toEqual([0.25, 0.25, 0.25, 1]);
  });

  test("the space has four components and the CMYK model", () => {
    const { kit, imports, spaces } = setup();
    const space = Number(imports._CGColorSpaceCreateDeviceCMYK?.(kit.args()));
    expect(space).not.toBe(0);
    expect(spaces._CGColorSpaceGetNumberOfComponents(kit.args(space))).toBe(4);
    expect(spaces._CGColorSpaceGetModel(kit.args(space))).toBe(2);
    const named = Number(imports._CGColorSpaceCreateWithName?.(kit.args(0)));
    expect(named).toBe(0);
  });

  test("a CGColor in the space keeps its components and draws as RGB", () => {
    const { kit, imports } = setup();
    const space = Number(imports._CGColorSpaceCreateDeviceCMYK?.(kit.args()));
    const color = kit.objects.colors.create(space, [1, 0, 0, 0, 1]);
    expect(kit.objects.colors.get(color)?.components).toEqual([1, 0, 0, 0, 1]);
    expect(kit.objects.colors.rgba(color)).toEqual([0, 1, 1, 1]);
  });
});
