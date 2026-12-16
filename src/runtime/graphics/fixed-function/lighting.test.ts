import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { GL, GraphicsBridge, RenderingAPI, type GraphicsCall } from "./host";
import { installLighting } from "./lighting";
import { lightingShader } from "./lighting-shader";
import { normalMatrix, scaling, translation } from "./matrix";
import { FixedState } from "./state";

const FRONT_AND_BACK = 0x408;

function fixture() {
  const memory = new Uint8Array(64),
    view = new DataView(memory.buffer),
    errors: number[] = [],
    state = new FixedState();
  const api: Record<string, GraphicsCall | undefined> = {};
  const bridge = new GraphicsBridge({
    api,
    gl: () => {
      throw new Error("Lighting state must not need a graphics context.");
    },
    currentAPI: () => RenderingAPI.OpenGLES1,
    currentContext: () => 1,
    boundArray: () => 0,
    read: (pointer, length) => memory.slice(pointer, pointer + length),
    write: (pointer, bytes) => memory.set(bytes, pointer),
    string: () => 0,
    error: (code) => errors.push(code),
  });
  installLighting(bridge, () => state);
  return {
    errors,
    state,
    call: (name: string, ...args: number[]) => api[`_gl${name}`]?.((i) => args[i] ?? 0),
    floats: (...values: number[]) =>
      values.forEach((value, index) => view.setFloat32(index * 4, value, true)),
  };
}

test("glLightfv stores colours and moves positions to eye coordinates", () => {
  const x = fixture();
  x.state.matrices.modelView.value = translation(10, 20, 30);
  x.floats(0.5, 0.25, 0, 1);
  x.call("Lightfv", GL.Light0 + 2, 0x1201, 0);
  x.floats(1, 2, 3, 1);
  x.call("Lightfv", GL.Light0, 0x1203, 0);
  x.floats(0, 0, 1, 0);
  x.call("Lightfv", GL.Light0 + 1, 0x1203, 0);
  expect(x.state.lighting.lights[2]?.diffuse).toEqual([0.5, 0.25, 0, 1]);
  expect(x.state.lighting.lights[0]?.position).toEqual([11, 22, 33, 1]);
  expect(x.state.lighting.lights[1]?.position).toEqual([0, 0, 1, 0]);
});

test("glMaterial sets both faces and rejects a single face or a bad shininess", () => {
  const x = fixture();
  x.floats(0.1, 0.2, 0.3, 1);
  x.call("Materialfv", FRONT_AND_BACK, 0x1602, 0);
  x.call("Materialf", FRONT_AND_BACK, 0x1601, floatBits(64));
  x.call("Materialf", FRONT_AND_BACK, 0x1601, floatBits(200));
  x.call("Materialf", 0x404, 0x1601, floatBits(1));
  const { material } = x.state.lighting;
  expect(material.ambient).toEqual(material.diffuse);
  expect(material.diffuse[1]).toBeCloseTo(0.2);
  expect(material.shininess).toBe(64);
  expect(x.errors).toEqual([GL.InvalidValue, GL.InvalidEnum]);
});

test("a draw uses only the enabled lights, and none without GL_LIGHTING", () => {
  const x = fixture(),
    points = { drawing: false, sprite: GL.PointSprite };
  x.state.capabilities.add(GL.Light0 + 3);
  expect(x.state.drawState(new Map(), GL.AlphaTest, points).lighting).toBeNull();
  x.state.capabilities.add(GL.Lighting);
  const { lighting } = x.state.drawState(new Map(), GL.AlphaTest, points);
  expect(lighting?.lights).toEqual([x.state.lighting.lights[3]]);
  expect(lightingShader(lighting).vertex).toContain("i < 1");
  expect(lightingShader(null).vertex).toBe("");
});

test("normals use the inverse transpose, so uneven scaling keeps them perpendicular", () => {
  expect([...normalMatrix(scaling(2, 4, 1))]).toEqual([0.5, 0, 0, 0, 0.25, 0, 0, 0, 1]);
});
