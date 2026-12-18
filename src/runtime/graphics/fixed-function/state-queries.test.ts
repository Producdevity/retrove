import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { GL } from "./host";
import { LogicOp, LogicOpWarnings } from "./logic-op";
import { FixedState } from "./state";
import { fixedFixture } from "./test-fixture";

const OUT = 256;
const AMBIENT = 0x1200;
const DIFFUSE = 0x1201;
const POSITION = 0x1203;
const SPOT_DIRECTION = 0x1204;
const SPOT_EXPONENT = 0x1205;
const SPOT_CUTOFF = 0x1206;
const LINEAR_ATTENUATION = 0x1208;
const EMISSION = 0x1600;
const SHININESS = 0x1601;
const AMBIENT_AND_DIFFUSE = 0x1602;
const FRONT = 0x404;
const BACK = 0x405;
const FRONT_AND_BACK = 0x408;
const ENV = 0x2300;
const MODE = 0x2200;
const COLOR = 0x2201;
const COMBINE = 0x8570;
const COMBINE_RGB = 0x8571;
const RGB_SCALE = 0x8573;
const SOURCE1_RGB = 0x8581;
const OPERAND0_ALPHA = 0x8598;
const MODULATE = 0x2100;

test("glGetLightfv and glGetLightxv return the stored light, positions in eye space", () => {
  const x = fixedFixture();
  x.call("Translatef", ...[1, 2, 3].map(floatBits));
  x.floats(0, 0.25, 0.5, 0.75, 1);
  x.call("Lightfv", GL.Light0 + 1, AMBIENT, 0);
  x.floats(0, 1, 1, 1, 1);
  x.call("Lightfv", GL.Light0 + 1, POSITION, 0);
  x.floats(0, 0, 0, -1);
  x.call("Lightfv", GL.Light0 + 1, SPOT_DIRECTION, 0);
  x.floats(0, 45);
  x.call("Lightfv", GL.Light0 + 1, SPOT_CUTOFF, 0);
  x.call("Lightf", GL.Light0 + 1, SPOT_EXPONENT, floatBits(16));
  x.call("Lightx", GL.Light0 + 1, LINEAR_ATTENUATION, 32768);
  const read = (name: number) => {
    x.call("GetLightfv", GL.Light0 + 1, name, OUT);
    return x.readFloats(OUT, 4);
  };
  expect(read(AMBIENT)).toEqual([0.25, 0.5, 0.75, 1]);
  expect(read(POSITION)).toEqual([2, 3, 4, 1]);
  expect(read(SPOT_DIRECTION).slice(0, 3)).toEqual([0, 0, -1]);
  expect(read(SPOT_EXPONENT)[0]).toBe(16);
  expect(read(SPOT_CUTOFF)[0]).toBe(45);
  expect(read(LINEAR_ATTENUATION)[0]).toBe(0.5);
  x.call("GetLightxv", GL.Light0 + 1, AMBIENT, OUT);
  expect(x.readWords(OUT, 4)).toEqual([16384, 32768, 49152, 65536]);
  x.call("GetLightxv", GL.Light0, DIFFUSE, OUT);
  expect(x.readWords(OUT, 4)).toEqual([65536, 65536, 65536, 65536]);
  expect(x.errors).toEqual([]);
});

test("light queries reject a bad light or parameter", () => {
  const x = fixedFixture();
  x.call("GetLightfv", GL.Light0 + 8, AMBIENT, OUT);
  x.call("GetLightxv", GL.Light0, 0x1234, OUT);
  x.call("GetLightfv", GL.Light0, 0x0b52, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum, GL.InvalidEnum, GL.InvalidEnum]);
});

test("glGetMaterial returns stored material for either face and rejects the rest", () => {
  const x = fixedFixture();
  x.floats(0, 0.1, 0.2, 0.3, 1);
  x.call("Materialfv", FRONT_AND_BACK, EMISSION, 0);
  x.call("Materialf", FRONT_AND_BACK, SHININESS, floatBits(40));
  x.call("GetMaterialfv", FRONT, EMISSION, OUT);
  expect(x.readFloats(OUT, 4).map((v) => Math.fround(v))).toEqual(
    [0.1, 0.2, 0.3, 1].map(Math.fround),
  );
  x.call("GetMaterialxv", BACK, SHININESS, OUT);
  expect(x.readWords(OUT, 1)).toEqual([40 * 65536]);
  x.call("GetMaterialfv", BACK, AMBIENT, OUT);
  expect(x.readFloats(OUT, 4)[0]).toBeCloseTo(0.2);
  expect(x.errors).toEqual([]);
  x.call("GetMaterialfv", FRONT_AND_BACK, AMBIENT, OUT);
  x.call("GetMaterialfv", FRONT, AMBIENT_AND_DIFFUSE, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum, GL.InvalidEnum]);
});

test("glGetTexEnv returns modes and combiner state as float, integer and fixed values", () => {
  const x = fixedFixture();
  expect((x.call("GetTexEnviv", ENV, MODE, OUT), x.readWords(OUT, 1))).toEqual([MODULATE]);
  x.call("TexEnvi", ENV, MODE, COMBINE);
  x.call("TexEnvi", ENV, COMBINE_RGB, 0x8575);
  x.call("TexEnvi", ENV, SOURCE1_RGB, 0x8576);
  x.call("TexEnvf", ENV, RGB_SCALE, floatBits(4));
  x.call("GetTexEnvfv", ENV, MODE, OUT);
  expect(x.readFloats(OUT, 1)).toEqual([COMBINE]);
  x.call("GetTexEnviv", ENV, COMBINE_RGB, OUT);
  expect(x.readWords(OUT, 1)).toEqual([0x8575]);
  x.call("GetTexEnvxv", ENV, SOURCE1_RGB, OUT);
  expect(x.readWords(OUT, 1)).toEqual([0x8576]);
  x.call("GetTexEnvxv", ENV, RGB_SCALE, OUT);
  expect(x.readWords(OUT, 1)).toEqual([4 * 65536]);
  x.call("GetTexEnviv", ENV, RGB_SCALE, OUT);
  expect(x.readWords(OUT, 1)).toEqual([4]);
  x.call("GetTexEnvfv", ENV, OPERAND0_ALPHA, OUT);
  expect(x.readFloats(OUT, 1)).toEqual([0x0302]);
  expect(x.errors).toEqual([]);
});

test("glGetTexEnv returns the colour and the point sprite flag, and rejects other names", () => {
  const x = fixedFixture();
  x.floats(0, 0.5, 0.25, 0, 1);
  x.call("TexEnvfv", ENV, COLOR, 0);
  x.call("GetTexEnvfv", ENV, COLOR, OUT);
  expect(x.readFloats(OUT, 4)).toEqual([0.5, 0.25, 0, 1]);
  x.call("GetTexEnvxv", ENV, COLOR, OUT);
  expect(x.readWords(OUT, 4)).toEqual([32768, 16384, 0, 65536]);
  x.call("GetTexEnviv", ENV, COLOR, OUT);
  expect(x.readWords(OUT, 4)).toEqual([0x3fffffff + 1, 0x1fffffff + 1, 0, 0x7fffffff]);
  x.call("TexEnvi", GL.PointSprite, GL.CoordReplace, 1);
  x.call("GetTexEnviv", GL.PointSprite, GL.CoordReplace, OUT);
  expect(x.readWords(OUT, 1)).toEqual([1]);
  expect(x.errors).toEqual([]);
  x.call("GetTexEnviv", 0x1234, MODE, OUT);
  x.call("GetTexEnviv", ENV, 0x1234, OUT);
  x.call("GetTexEnviv", ENV, GL.CoordReplace, OUT);
  x.call("GetTexEnviv", GL.PointSprite, MODE, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum, GL.InvalidEnum, GL.InvalidEnum, GL.InvalidEnum]);
});

test("glGetPointerv returns the guest address each array was given, per client texture unit", () => {
  const x = fixedFixture();
  const get = (name: number) => (x.call("GetPointerv", name, OUT), x.readWords(OUT, 1)[0]);
  expect(get(0x808e)).toBe(0);
  x.call("VertexPointer", 3, GL.Float, 12, 0x1000);
  x.call("NormalPointer", GL.Float, 12, 0x2000);
  x.call("ColorPointer", 4, GL.UnsignedByte, 4, 0x3000);
  x.call("TexCoordPointer", 2, GL.Float, 8, 0x4000);
  x.call("ClientActiveTexture", GL.Texture0 + 1);
  x.call("TexCoordPointer", 2, GL.Float, 8, 0x5000);
  x.call("PointSizePointerOES", GL.Float, 4, 0xdead0000);
  expect([get(0x808e), get(0x808f), get(0x8090), get(0x8092), get(0x898c)]).toEqual([
    0x1000,
    0x2000,
    0x3000,
    0x5000,
    0xdead0000 | 0,
  ]);
  x.call("ClientActiveTexture", GL.Texture0);
  expect(get(0x8092)).toBe(0x4000);
  expect(x.errors).toEqual([]);
  x.call("GetPointerv", 0x1234, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum]);
});

test("glLogicOp and GL_COLOR_LOGIC_OP are stored exactly and queried back", () => {
  const x = fixedFixture();
  x.call("GetIntegerv", 0x0bf0, OUT);
  expect(x.readWords(OUT, 1)).toEqual([LogicOp.Copy]);
  x.call("LogicOp", LogicOp.Xor);
  x.call("GetIntegerv", 0x0bf0, OUT);
  expect(x.readWords(OUT, 1)).toEqual([LogicOp.Xor]);
  expect(x.call("IsEnabled", GL.ColorLogicOp)).toBe(0);
  x.call("Enable", GL.ColorLogicOp);
  expect(x.call("IsEnabled", GL.ColorLogicOp)).toBe(1);
  x.call("LogicOp", 0x1234);
  x.call("GetIntegerv", 0x0bf0, OUT);
  expect(x.readWords(OUT, 1)).toEqual([LogicOp.Xor]);
  expect(x.errors).toEqual([GL.InvalidEnum]);
});

test("an enabled logic op other than GL_COPY is reported once and drawn as GL_COPY", () => {
  const sink: unknown[] = [];
  const warnings = new LogicOpWarnings((level, area, message, details) =>
    sink.push([level, area, message, details]),
  );
  const state = new FixedState();
  warnings.check(state);
  state.logicOp = LogicOp.Xor;
  warnings.check(state);
  state.capabilities.add(GL.ColorLogicOp);
  warnings.check(state);
  warnings.check(state);
  state.logicOp = LogicOp.Copy;
  warnings.check(state);
  expect(sink).toEqual([
    [
      "warn",
      "graphics",
      "OpenGL ES 1 logic op unsupported; drawing as GL_COPY",
      { operation: "Xor", value: LogicOp.Xor },
    ],
  ]);
});

test("DrawArrays reports the logic op through the diagnostics sink before drawing", () => {
  const x = fixedFixture();
  x.call("EnableClientState", GL.VertexArray);
  x.call("VertexPointer", 3, GL.Float, 0, 0x100);
  x.call("EnableClientState", GL.ColorArray);
  x.call("ColorPointer", 4, GL.UnsignedByte, 0, 0x200);
  for (const unit of [0, 1]) {
    x.call("ClientActiveTexture", GL.Texture0 + unit);
    x.call("EnableClientState", GL.TextureArray);
    x.call("TexCoordPointer", 2, GL.Float, 0, 0x300);
  }
  x.call("LogicOp", LogicOp.Invert);
  x.call("Enable", GL.ColorLogicOp);
  expect(() => x.call("DrawArrays", 4, 0, 3)).toThrow("state-only test");
  expect(() => x.call("DrawArrays", 4, 0, 3)).toThrow("state-only test");
  expect(x.diagnostics.map((entry) => [entry.level, entry.details])).toEqual([
    ["warn", { operation: "Invert", value: LogicOp.Invert }],
  ]);
});
