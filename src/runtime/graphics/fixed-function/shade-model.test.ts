import { afterEach, expect, test, vi } from "vite-plus/test";
import { GL } from "./host";
import { COMBINE_MODE, CombineFunction, setCombine } from "./texture-combine";
import { Attribute, programKey, shaderSource, type FixedDrawState } from "./shader";
import { drawnShadeModel, flatShadingSupported, ShadeModelWarnings } from "./shade-model";
import { FixedState } from "./state";
import { fixedFixture } from "./test-fixture";
import { FogMode } from "./fog";

const OUT = 128;
const SHADE_MODEL = 0x0b54;
const COMBINE_RGB = 0x8571;
const GLSL_300 = "#version 300 es";

function drawState(
  configure: (state: FixedState) => void,
  shadeModel: number,
  points = false,
): FixedDrawState {
  const state = new FixedState();
  configure(state);
  state.shadeModel = shadeModel;
  return state.drawState(new Map(), GL.AlphaTest, { drawing: points, sprite: GL.PointSprite });
}

const textured = (state: FixedState) => {
  const stage = state.texture(0);
  stage.enabled = true;
  stage.mode = COMBINE_MODE;
  setCombine(stage.combine, COMBINE_RGB, CombineFunction.Interpolate);
};
const lit = (state: FixedState) => {
  state.capabilities.add(GL.Lighting);
  state.capabilities.add(GL.Light0);
};
const twoSidedLit = (state: FixedState) => {
  lit(state);
  state.lighting.twoSided = true;
};
const fogged = (state: FixedState) => {
  state.capabilities.add(GL.Fog);
  state.fog.mode = FogMode.Linear;
};
const clipped = (state: FixedState) => {
  state.capabilities.add(GL.ClipPlane0);
  state.capabilities.add(GL.ClipPlane0 + 1);
};
const attenuatedPoints = (state: FixedState) => {
  state.enabledArrays.add(Attribute.PointSize);
  state.point.attenuation = [0, 1, 0];
};

const KEYS: readonly [string, (state: FixedState) => void, boolean][] = [
  ["texture combine", textured, false],
  ["lighting", lit, false],
  ["two-sided lighting", twoSidedLit, false],
  ["fog", fogged, false],
  ["points", attenuatedPoints, true],
  ["clip planes", clipped, false],
  ["everything", (s) => [textured, twoSidedLit, fogged, clipped].forEach((f) => f(s)), false],
];

afterEach(() => vi.unstubAllGlobals());

test.each(KEYS)("flat %s compiles from a GLSL ES 3.00 translation", (_name, configure, points) => {
  const { vertex, fragment } = shaderSource(drawState(configure, GL.Flat, points));
  expect(vertex.startsWith(`${GLSL_300}\n`)).toBe(true);
  expect(fragment.startsWith(`${GLSL_300}\n`)).toBe(true);
  expect(vertex).toContain("flat out vec4 vColor;");
  expect(fragment).toContain("flat in vec4 vColor;");
  expect(fragment).toContain("out vec4 fragColor;");
  expect(fragment).toContain("fragColor = color;");
  for (const source of [vertex, fragment]) {
    expect(source).not.toMatch(/\b(attribute|varying|gl_FragColor|texture2D|texture2DProj)\b/);
  }
  expect(vertex).not.toMatch(/(?<!flat )out vec4 vColor;/);
  const varyings = [...`${vertex}${fragment}`.matchAll(/(flat )?(?:in|out) \w+ (\w+);/g)];
  const flatNames = new Set(varyings.flatMap(([, flat, name]) => (flat && name ? [name] : [])));
  const smoothNames = new Set(varyings.flatMap(([, flat, name]) => (!flat && name ? [name] : [])));
  expect([...flatNames].every((name) => ["vColor", "vBackColor"].includes(name))).toBe(true);
  expect([...smoothNames].some((name) => flatNames.has(name))).toBe(false);
});

test("flat lighting flattens the back colour and keeps fog, clip and texture varyings smooth", () => {
  const { vertex, fragment } = shaderSource(
    drawState((s) => [textured, twoSidedLit, fogged, clipped].forEach((f) => f(s)), GL.Flat),
  );
  expect(vertex).toContain("flat out vec4 vBackColor;");
  expect(fragment).toContain("flat in vec4 vBackColor;");
  for (const smooth of ["vec4 vTexture0", "float vFogDepth", "float vClip0", "float vClip1"])
    expect(vertex).toContain(`out ${smooth};`);
  expect(vertex).not.toContain("flat out float");
  expect(vertex).not.toContain("flat out vec4 vTexture0");
  expect(fragment).toContain("textureProj(uTexture0, vTexture0)");
});

test("flat points sample point sprites with texture()", () => {
  const state = new FixedState();
  state.capabilities.add(GL.PointSprite);
  const stage = state.texture(0);
  stage.enabled = true;
  stage.coordReplace = true;
  state.shadeModel = GL.Flat;
  const { fragment } = shaderSource(
    state.drawState(new Map(), GL.AlphaTest, { drawing: true, sprite: GL.PointSprite }),
  );
  expect(fragment).toContain("texture(uTexture0, gl_PointCoord)");
});

test.each(KEYS)("smooth %s keeps its GLSL ES 1.00 source", (_name, configure, points) => {
  const { vertex, fragment } = shaderSource(drawState(configure, GL.Smooth, points));
  for (const source of [vertex, fragment]) {
    expect(source).not.toContain("#version");
    expect(source).not.toContain("flat ");
  }
  expect(vertex).toContain("attribute vec4 aPosition;");
  expect(vertex).toContain("varying vec4 vColor;");
  expect(fragment).toContain("gl_FragColor = color;");
  expect(fragment).not.toContain("fragColor");
});

test("the program key tells smooth from flat for every representative state", () => {
  for (const [, configure, points] of KEYS)
    expect(programKey(drawState(configure, GL.Flat, points))).not.toBe(
      programKey(drawState(configure, GL.Smooth, points)),
    );
});

test("glShadeModel stores the mode and glGetIntegerv returns it", () => {
  const x = fixedFixture();
  x.call("GetIntegerv", SHADE_MODEL, OUT);
  expect(x.readWords(OUT, 1)).toEqual([GL.Smooth]);
  x.call("ShadeModel", GL.Flat);
  x.call("GetIntegerv", SHADE_MODEL, OUT);
  expect(x.readWords(OUT, 1)).toEqual([GL.Flat]);
  x.call("ShadeModel", GL.Smooth);
  x.call("GetIntegerv", SHADE_MODEL, OUT);
  expect(x.readWords(OUT, 1)).toEqual([GL.Smooth]);
  expect(x.errors).toEqual([]);
});

test("an invalid shade model raises GL_INVALID_ENUM and keeps the stored mode", () => {
  const x = fixedFixture();
  x.call("ShadeModel", GL.Flat);
  x.call("ShadeModel", 0x1234);
  x.call("GetIntegerv", SHADE_MODEL, OUT);
  expect(x.readWords(OUT, 1)).toEqual([GL.Flat]);
  expect(x.errors).toEqual([GL.InvalidEnum]);
});

test("without WebGL 2 flat shading draws smooth and warns once", () => {
  const sink: unknown[] = [];
  const warnings = new ShadeModelWarnings((level, area, message) =>
    sink.push([level, area, message]),
  );
  warnings.check(GL.Smooth, false);
  warnings.check(GL.Flat, true);
  expect(sink).toEqual([]);
  warnings.check(GL.Flat, false);
  warnings.check(GL.Flat, false);
  warnings.check(GL.Smooth, false);
  expect(sink).toEqual([
    ["warn", "graphics", "OpenGL ES 1 flat shading needs WebGL 2; drawing as GL_SMOOTH"],
  ]);
  expect(drawnShadeModel(GL.Flat, false)).toBe(GL.Smooth);
  expect(drawnShadeModel(GL.Flat, true)).toBe(GL.Flat);
});

test("only a WebGL 2 context supports flat shading", () => {
  class FakeWebGL2 {}
  expect(flatShadingSupported(new FakeWebGL2())).toBe(false);
  vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
  expect(flatShadingSupported(new FakeWebGL2())).toBe(true);
  expect(flatShadingSupported({})).toBe(false);
});
