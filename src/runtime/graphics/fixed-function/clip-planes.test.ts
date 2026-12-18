import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { clipShader, eyePlane } from "./clip-planes";
import { GL } from "./host";
import { scaling, translation } from "./matrix";
import { inverse } from "./matrix-inverse";
import { shaderSource } from "./shader";
import { FixedState } from "./state";
import { fixedFixture } from "./test-fixture";

const OUT = 128;
const MAX_CLIP_PLANES = 0x0d32;
const MODEL_VIEW = 0x0ba6;

test("the inverse undoes the matrix and a singular matrix has none", () => {
  const matrix = Float32Array.from([2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1, 0, 3, 5, 7, 1]);
  const product = inverse(matrix);
  expect(product && [...product]).toEqual([
    0.5, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 1, 0, -1.5, -1.25, -7, 1,
  ]);
  expect(inverse(scaling(1, 0, 1))).toBeUndefined();
});

test("a plane moves to eye space by the inverse of the modelview at specification time", () => {
  const plane = eyePlane([0, 0, 1, 0], translation(0, 0, -5));
  expect(plane).toEqual([0, 0, 1, 5]);
  expect(eyePlane([2, 0, 0, 1], scaling(2, 2, 2))).toEqual([1, 0, 0, 1]);
  expect(eyePlane([1, 2, 3, 4], scaling(1, 0, 1))).toEqual([0, 0, 0, 0]);
});

test("glClipPlanef stores the eye plane and later modelview changes do not move it", () => {
  const x = fixedFixture();
  x.call("Translatef", ...[0, 0, -5].map(floatBits));
  x.floats(0, 0, 0, 1, 0);
  x.call("ClipPlanef", GL.ClipPlane0 + 2, 0);
  x.call("Translatef", ...[1, 0, 0].map(floatBits));
  x.call("GetClipPlanef", GL.ClipPlane0 + 2, OUT);
  expect(x.readFloats(OUT, 4)).toEqual([0, 0, 1, 5]);
  x.call("GetClipPlanef", GL.ClipPlane0, OUT);
  expect(x.readFloats(OUT, 4)).toEqual([0, 0, 0, 0]);
  x.call("GetFloatv", MODEL_VIEW, OUT);
  expect(x.errors).toEqual([]);
});

test("glClipPlanex reads 16.16 fixed point and glGetClipPlanex returns it", () => {
  const x = fixedFixture();
  x.call("Scalex", 2 * 65536, 2 * 65536, 2 * 65536);
  x.words(0, 2 * 65536, -65536, 0, 32768);
  x.call("ClipPlanex", GL.ClipPlane0 + 5, 0);
  x.call("GetClipPlanex", GL.ClipPlane0 + 5, OUT);
  expect(x.readWords(OUT, 4)).toEqual([65536, -32768, 0, 32768]);
  expect(x.errors).toEqual([]);
});

test("planes outside GL_CLIP_PLANE0..5 raise GL_INVALID_ENUM", () => {
  const x = fixedFixture();
  x.call("ClipPlanef", GL.ClipPlane0 + 6, 0);
  x.call("ClipPlanex", GL.ClipPlane0 - 1, 0);
  x.call("GetClipPlanef", GL.ClipPlane0 + 6, OUT);
  x.call("GetClipPlanex", 0, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum, GL.InvalidEnum, GL.InvalidEnum, GL.InvalidEnum]);
});

test("GL_CLIP_PLANEi enables with glEnable, disables with glDisable and answers glIsEnabled", () => {
  const x = fixedFixture();
  x.call("Enable", GL.ClipPlane0 + 3);
  expect([x.call("IsEnabled", GL.ClipPlane0 + 3), x.call("IsEnabled", GL.ClipPlane0 + 4)]).toEqual([
    1, 0,
  ]);
  x.call("Disable", GL.ClipPlane0 + 3);
  expect(x.call("IsEnabled", GL.ClipPlane0 + 3)).toBe(0);
  expect(x.errors).toEqual([]);
});

test("the implementation reports the six planes iOS reports", () => {
  const x = fixedFixture();
  x.call("GetIntegerv", MAX_CLIP_PLANES, OUT);
  expect(x.readWords(OUT, 1)).toEqual([6]);
});

test("a draw carries only enabled planes and its shader discards negative distances", () => {
  const state = new FixedState();
  state.clip.equations[1] = [0, 1, 0, 2];
  state.clip.equations[4] = [1, 0, 0, 0];
  state.capabilities.add(GL.ClipPlane0 + 4);
  state.capabilities.add(GL.ClipPlane0 + 1);
  const draw = state.drawState(new Map(), GL.AlphaTest, { drawing: false, sprite: GL.PointSprite });
  expect(draw.clipPlanes).toEqual([
    [0, 1, 0, 2],
    [1, 0, 0, 0],
  ]);
  const source = shaderSource(draw);
  expect(source.vertex).toContain("uniform vec4 uClipPlanes[2];");
  expect(source.vertex).toContain("vClip1 = dot(clipEye, uClipPlanes[1]);");
  expect(source.fragment).toContain("if (vClip0 < 0.0) discard;");
  expect(source.fragment).toContain("if (vClip1 < 0.0) discard;");
  const none = shaderSource({ ...draw, clipPlanes: [] });
  expect(none.vertex + none.fragment).not.toContain("vClip");
  expect(clipShader(0).fragment).toBe("");
});
