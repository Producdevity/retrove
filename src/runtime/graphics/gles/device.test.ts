import { expect, test } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";

const LARGE = 16_384;
const answers = { getParameter: () => LARGE, getExtension: () => ({}) };
const text = (x: ReturnType<typeof guestDriver>, name: number) =>
  x.text(Number(x.call("GetString", name)));
const extensions = (x: ReturnType<typeof guestDriver>) => text(x, Gles.Extensions).split(" ");

test("each rendering API has the strings of a PowerVR SGX 543", () => {
  const x = guestDriver({ answers });
  expect(text(x, Gles.Vendor)).toBe("Imagination Technologies");
  expect(text(x, Gles.Renderer)).toBe("PowerVR SGX 543");
  expect(text(x, Gles.Version)).toMatch(/^OpenGL ES 2\.0 /);
  expect(text(x, Gles.ShadingLanguageVersion)).toBe("OpenGL ES GLSL ES 1.00");
  x.use(1);
  expect(text(x, Gles.Version)).toMatch(/^OpenGL ES-CM 1\.1 /);
  expect(x.call("GetString", Gles.ShadingLanguageVersion)).toBe(0);
  expect(x.error()).toBe(Gles.InvalidEnum);
});

test("the extension lists hold what works, and differ by rendering API", () => {
  const x = guestDriver({ answers }),
    modern = extensions(x);
  x.use(1);
  const fixed = extensions(x);
  expect(modern).toMatchSnapshot("OpenGL ES 2.0");
  expect(fixed).toMatchSnapshot("OpenGL ES 1.1");
  const old = guestDriver({ webgl2: false, answers: { getExtension: () => null } });
  expect(extensions(old)).toMatchSnapshot("OpenGL ES 2.0 on a bare WebGL 1");
});

test("limits are those of the device, or of the browser where it has less", () => {
  const x = guestDriver({ answers });
  const limits = (driver: typeof x) =>
    [0x0d33, 0x84e8, 0x8869, 0x8dfb, 0x8dfd, 0x8dfc, 0x8872, 0x8b4d, 0x8d57].map(
      (name) => driver.integers("GetIntegerv", [name])[0],
    );
  expect(limits(x)).toEqual([4096, 4096, 16, 128, 64, 8, 8, 8, 4]);
  const small = guestDriver({ answers: { ...answers, getParameter: () => 5 } });
  expect(limits(small)).toEqual([5, 5, 5, 5, 5, 5, 5, 5, 4]);
});

test("the compressed formats are PVRTC, with palettes under OpenGL ES 1.1", () => {
  const x = guestDriver({ answers });
  expect(x.integers("GetIntegerv", [Gles.NumCompressedTextureFormats])).toEqual([8]);
  x.use(1);
  expect(x.integers("GetIntegerv", [Gles.NumCompressedTextureFormats])).toEqual([18]);
});

test("texture bindings, colours and 64-bit integers are answered in the guest's terms", () => {
  const x = guestDriver({ answers: { getParameter: () => Float32Array.of(1, 0.5, 0, 1) } });
  x.call("TexImage2D", 0x0de1, 0, Gles.Rgba, 1, 1, 0, Gles.Rgba, Gles.UnsignedByte, 0);
  expect(x.integers("GetIntegerv", [0x8069])).toEqual([0]);
  const texture = x.generate("Textures");
  x.call("BindTexture", 0x0de1, texture);
  expect(x.integers("GetIntegerv", [0x8069])).toEqual([texture]);
  expect(x.integers("GetInteger64vAPPLE", [0x8069], 2)).toEqual([texture, 0]);
  expect(x.integers("GetIntegerv", [0x0c22], 4)).toEqual([0x7fffffff, 0x40000000, 0, 0x7fffffff]);
});

test("buffer mappings can be queried", () => {
  const x = guestDriver(),
    ARRAY = 0x8892,
    query = (name: number) => x.integers("GetBufferParameteriv", [ARRAY, name])[0];
  x.call("BindBuffer", ARRAY, x.generate("Buffers"));
  x.call("BufferData", ARRAY, 64, 0, Gles.StaticDraw);
  expect([query(0x88bb), query(0x88bc), query(0x9120)]).toEqual([Gles.WriteOnlyOes, 0, 0]);
  x.call("MapBufferRangeEXT", ARRAY, 16, 32, 0x2 | 0x10);
  expect([0x88bc, 0x911f, 0x9120, 0x9121].map(query)).toEqual([1, 0x12, 32, 16]);
  x.call("BindBuffer", ARRAY, 0);
  x.call("GetBufferParameteriv", ARRAY, 0x88bc, 64);
  expect(x.error()).toBe(Gles.InvalidOperation);
});
