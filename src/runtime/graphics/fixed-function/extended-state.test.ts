import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { guestDriver } from "../gles/test-driver";
import { GL } from "./host";
import { fixedFixture } from "./test-fixture";

const OUT = 256;
const PALETTE = 0x8840;
const MODELVIEW_MATRIX = 0x0ba6;
const STACK_OVERFLOW = 0x0503;
const STACK_UNDERFLOW = 0x0504;
const TEXTURE = 0x0de1;
const CROP = 0x8b9d;

test("array state is queried as it was set, per client texture unit", () => {
  const x = fixedFixture();
  const get = (name: number) => (x.call("GetIntegerv", name, OUT), x.readWords(OUT, 1)[0]);
  expect([get(0x807a), get(0x807b), get(0x807c)]).toEqual([4, GL.Float, 0]);
  x.call("VertexPointer", 3, GL.Short, 12, 64);
  x.call("NormalPointer", GL.Byte, 8, 64);
  x.call("ClientActiveTexture", GL.Texture0 + 7);
  x.call("TexCoordPointer", 2, GL.Fixed, 16, 64);
  x.call("MatrixIndexPointerOES", 3, GL.UnsignedByte, 4, 64);
  x.call("WeightPointerOES", 3, GL.Float, 24, 64);
  expect([get(0x807a), get(0x807b), get(0x807c)]).toEqual([3, GL.Short, 12]);
  expect([get(0x807e), get(0x807f)]).toEqual([GL.Byte, 8]);
  expect([get(0x8088), get(0x8089), get(0x808a)]).toEqual([2, GL.Fixed, 16]);
  expect([get(0x8846), get(0x8847), get(0x8848)]).toEqual([3, GL.UnsignedByte, 4]);
  expect([get(0x86ab), get(0x86a9), get(0x86aa)]).toEqual([3, GL.Float, 24]);
  expect(x.call("IsEnabled", GL.VertexArray)).toBe(0);
  x.call("EnableClientState", GL.VertexArray);
  expect(x.call("IsEnabled", GL.VertexArray)).toBe(1);
  expect(x.errors).toEqual([]);
});

test("the matrix palette has eleven matrices without a stack", () => {
  const x = fixedFixture();
  const limits = [0x8842, 0x86a4].map(
    (name) => (x.call("GetIntegerv", name, OUT), x.readWords(OUT, 1)[0]),
  );
  expect(limits).toEqual([11, 4]);
  x.call("Translatef", floatBits(5), 0, 0);
  x.call("MatrixMode", PALETTE);
  x.call("PushMatrix");
  x.call("PopMatrix");
  expect(x.errors).toEqual([STACK_OVERFLOW, STACK_UNDERFLOW]);
  x.call("CurrentPaletteMatrixOES", 11);
  expect(x.errors.at(-1)).toBe(GL.InvalidValue);
  x.call("CurrentPaletteMatrixOES", 10);
  x.call("GetIntegerv", 0x8843, OUT);
  expect(x.readWords(OUT, 1)).toEqual([10]);
  x.call("LoadPaletteFromModelViewMatrixOES");
  x.call("Translatef", floatBits(1), 0, 0);
  x.call("GetFloatv", MODELVIEW_MATRIX, OUT);
  expect(x.readFloats(OUT, 16)[12]).toBe(5);
  x.call("WeightPointerOES", 5, GL.Float, 0, 0);
  x.call("MatrixIndexPointerOES", 1, GL.Float, 0, 0);
  expect(x.errors.slice(-2)).toEqual([GL.InvalidValue, GL.InvalidEnum]);
});

test("integer queries spread colours over the whole range, and keep other values", () => {
  const x = fixedFixture();
  x.call("Color4f", ...[1, 0, 0.5, 1].map(floatBits));
  x.call("GetIntegerv", 0x0b00, OUT);
  expect(x.readWords(OUT, 4)).toEqual([0x7fffffff, 0, 0x40000000, 0x7fffffff]);
  x.call("Fogf", 0x0b64, floatBits(20));
  x.call("GetIntegerv", 0x0b64, OUT);
  expect(x.readWords(OUT, 1)).toEqual([20]);
});

test("hints, multisampling and the level-of-detail bias are state of the fixed pipeline", () => {
  const x = fixedFixture();
  x.call("Hint", 0x0c50, 0x1102);
  x.call("GetIntegerv", 0x0c50, OUT);
  expect(x.readWords(OUT, 1)).toEqual([0x1102]);
  expect(x.call("IsEnabled", GL.Multisample)).toBe(1);
  x.call("TexEnvf", GL.FilterControl, GL.LodBias, floatBits(-9));
  x.call("GetTexEnvfv", GL.FilterControl, GL.LodBias, OUT);
  expect(x.readFloats(OUT, 1)).toEqual([-4]);
  x.call("Hint", 0x0c50, 1);
  expect(x.errors).toEqual([GL.InvalidEnum]);
});

test("the crop rectangle belongs to the bound texture and OpenGL ES 1.1", () => {
  const x = guestDriver({ api: 1 }),
    first = x.generate("Textures"),
    second = x.generate("Textures");
  x.call("BindTexture", TEXTURE, first);
  x.call("TexParameterfv", TEXTURE, CROP, x.put(Float32Array.of(1, 2, 3, -4)));
  x.call("BindTexture", TEXTURE, second);
  expect(x.integers("GetTexParameteriv", [TEXTURE, CROP], 4)).toEqual([0, 0, 0, 0]);
  x.call("BindTexture", TEXTURE, first);
  expect(x.integers("GetTexParameteriv", [TEXTURE, CROP], 4)).toEqual([1, 2, 3, -4]);
  x.call("TexParameteri", TEXTURE, CROP, 1);
  expect(x.error()).toBe(GL.InvalidEnum);
  x.call("DrawTexiOES", 0, 0, 0, 0, 4);
  expect(x.error()).toBe(GL.InvalidValue);
  x.use(2);
  x.call("DrawTexiOES", 0, 0, 0, 4, 4);
  expect(x.error()).toBe(GL.InvalidOperation);
});

test("GL_GENERATE_MIPMAP follows every change of level 0", () => {
  const x = guestDriver({ api: 1 });
  x.call("BindTexture", TEXTURE, x.generate("Textures"));
  const upload = (level: number) =>
    x.call("TexImage2D", TEXTURE, level, 0x1908, 4, 4, 0, 0x1908, 0x1401, 0);
  upload(0);
  expect(x.driver("generateMipmap")).toEqual([]);
  x.call("TexParameteri", TEXTURE, 0x8191, 1);
  upload(0);
  upload(1);
  x.call("TexSubImage2D", TEXTURE, 0, 0, 0, 1, 1, 0x1908, 0x1401, x.put(new Uint8Array(4)));
  expect(x.driver("generateMipmap")).toEqual([[TEXTURE], [TEXTURE]]);
});
