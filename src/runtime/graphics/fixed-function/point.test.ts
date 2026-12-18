import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { GL } from "./host";
import { PointParameter, PointState, aliasedPointRange, pointDraw, pointLimits } from "./point";
import { fixedFixture } from "./test-fixture";
import { Attribute, shaderSource } from "./shader";
import { FixedState } from "./state";

const OUT = 128;
const draw = (state: FixedState, drawing = true) =>
  state.drawState(new Map(), GL.AlphaTest, { drawing, sprite: GL.PointSprite });

test("glPointSize and glPointSizex are the guest entry points; both reject non-positive sizes", () => {
  const x = fixedFixture();
  expect([x.has("PointSize"), x.has("PointSizex"), x.has("PointSizef")]).toEqual([
    true,
    true,
    false,
  ]);
  x.call("PointSize", floatBits(2.5));
  x.call("GetFloatv", 0x0b11, OUT);
  expect(x.readFloats(OUT, 1)).toEqual([2.5]);
  x.call("PointSizex", 3 * 65536);
  x.call("GetFixedv", 0x0b11, OUT);
  expect(x.readWords(OUT, 1)).toEqual([3 * 65536]);
  x.call("PointSize", floatBits(0));
  x.call("PointSizex", -65536);
  expect(x.errors).toEqual([GL.InvalidValue, GL.InvalidValue]);
});

test("glPointParameter stores each parameter in float and fixed point and reads it back", () => {
  const x = fixedFixture();
  x.call("PointParameterf", PointParameter.SizeMin, floatBits(2));
  x.call("PointParameterx", PointParameter.SizeMax, 20 * 65536);
  x.call("PointParameterf", PointParameter.FadeThreshold, floatBits(1.5));
  x.floats(0, 1, 0.5, 0.25);
  x.call("PointParameterfv", PointParameter.DistanceAttenuation, 0);
  for (const [name, expected] of [
    [PointParameter.SizeMin, [2]],
    [PointParameter.SizeMax, [20]],
    [PointParameter.FadeThreshold, [1.5]],
    [PointParameter.DistanceAttenuation, [1, 0.5, 0.25]],
  ] as const) {
    x.call("GetFloatv", name, OUT);
    expect(x.readFloats(OUT, expected.length)).toEqual([...expected]);
  }
  x.words(0, 2 * 65536, 0, 32768);
  x.call("PointParameterxv", PointParameter.DistanceAttenuation, 0);
  x.call("GetFixedv", PointParameter.DistanceAttenuation, OUT);
  expect(x.readWords(OUT, 3)).toEqual([2 * 65536, 0, 32768]);
  expect(x.errors).toEqual([]);
});

test("glPointParameter reports bad names, negative sizes and a scalar attenuation", () => {
  const x = fixedFixture();
  x.call("PointParameterf", 0x1234, floatBits(1));
  x.call("PointParameterf", PointParameter.SizeMin, floatBits(-1));
  x.call("PointParameterx", PointParameter.FadeThreshold, -1);
  x.call("PointParameterf", PointParameter.DistanceAttenuation, floatBits(1));
  x.floats(0, -3);
  x.call("PointParameterfv", PointParameter.SizeMax, 0);
  x.call("PointParameterxv", 0x1234, 0);
  expect(x.errors).toEqual([
    GL.InvalidEnum,
    GL.InvalidValue,
    GL.InvalidValue,
    GL.InvalidEnum,
    GL.InvalidValue,
    GL.InvalidEnum,
  ]);
  x.call("GetFloatv", PointParameter.SizeMin, OUT);
  expect(x.readFloats(OUT, 1)).toEqual([0]);
});

test("limits follow the ES 1.1 range clamped to what WebGL can draw", () => {
  const point = new PointState();
  point.min = 2;
  point.max = 100;
  const range = aliasedPointRange(new Float32Array([1, 64]));
  expect(pointLimits(range, pointDraw(point, true))).toEqual([2, 64]);
  expect(aliasedPointRange(undefined)).toEqual([1, 1]);
});

test("attenuation shades points only, and the program says so", () => {
  const state = new FixedState();
  state.point.attenuation = [0.5, 0.1, 0];
  const points = draw(state),
    triangles = draw(state, false);
  expect([points.point.attenuated, triangles.point.attenuated]).toEqual([true, false]);
  const attenuated = shaderSource(points).vertex;
  expect(attenuated).toContain("uPointAttenuation");
  expect(attenuated).toContain("inversesqrt(pointScale)");
  expect(attenuated).toContain("clamp(");
  expect(shaderSource(points).fragment).toContain("color.a *= vPointFade;");
  const plain = shaderSource(triangles);
  expect(plain.vertex).toContain("gl_PointSize = clamp(uPoint.x, uPoint.y, uPoint.z);");
  expect(plain.vertex).not.toContain("uPointAttenuation");
  expect(plain.fragment).not.toContain("vPointFade");
});

test("per-vertex point sizes use the same clamp", () => {
  const state = new FixedState();
  state.enabledArrays.add(Attribute.PointSize);
  const { vertex } = shaderSource(draw(state, false));
  expect(vertex).toContain("attribute float aPointSize;");
  expect(vertex).toContain("clamp(aPointSize, uPoint.y, uPoint.z)");
});
