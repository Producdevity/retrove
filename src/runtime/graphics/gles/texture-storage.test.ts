import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";
import { Sized } from "./texture-formats";
import { TextureParameter } from "./texture-state";

const TEXTURE = 0x0de1;
const FRAMEBUFFER_COMPLETE = "FRAMEBUFFER_COMPLETE";

beforeEach(() => vi.stubGlobal("WebGLFramebuffer", class {}));
afterEach(() => vi.unstubAllGlobals());

function storage({ pvrtc = false } = {}) {
  const x = guestDriver({
    answers: {
      checkFramebufferStatus: () => FRAMEBUFFER_COMPLETE,
      getExtension: () => (pvrtc ? {} : null),
    },
  });
  const create = (levels: number, format: number, width: number, height = width) => {
    const name = x.generate("Textures");
    x.call("BindTexture", TEXTURE, name);
    x.call("TexStorage2DEXT", TEXTURE, levels, format, width, height);
    return name;
  };
  return { ...x, create };
}

test("glTexStorage2DEXT allocates every level once and makes the texture immutable", () => {
  const x = storage();
  x.create(3, Sized.Bgra8, 4);
  expect(x.driver("texStorage2D")).toEqual([[TEXTURE, 3, Sized.Rgba8, 4, 4]]);
  expect(x.integers("GetTexParameteriv", [TEXTURE, TextureParameter.ImmutableFormat])).toEqual([1]);
  x.call("TexImage2D", TEXTURE, 0, Gles.Rgba, 4, 4, 0, Gles.Rgba, Gles.UnsignedByte, 0);
  expect(x.error()).toBe(Gles.InvalidOperation);
  x.call("TexStorage2DEXT", TEXTURE, 1, Sized.Rgba8, 4, 4);
  expect(x.error()).toBe(Gles.InvalidOperation);
});

test("texels of an immutable luminance texture upload in its RGBA storage", () => {
  const x = storage();
  x.create(1, Sized.Luminance8, 4);
  const pixels = x.put(Uint8Array.of(7, 9, 0, 0));
  x.call("TexSubImage2D", TEXTURE, 0, 0, 0, 2, 1, Gles.Luminance, Gles.UnsignedByte, pixels);
  expect(x.driver("texStorage2D")[0]?.[2]).toBe(Sized.Rgba8);
  expect(x.driver("texSubImage2D")[0]?.slice(-3)).toEqual([
    Gles.Rgba,
    Gles.UnsignedByte,
    Uint8Array.of(7, 7, 7, 255, 9, 9, 9, 255),
  ]);
});

test.each([
  [[TEXTURE, 0, Sized.Rgba8, 4, 4], Gles.InvalidValue],
  [[TEXTURE, 1, Sized.Rgba8, 0, 4], Gles.InvalidValue],
  [[TEXTURE, 4, Sized.Rgba8, 4, 4], Gles.InvalidOperation],
  [[TEXTURE, 2, Sized.Rgba8, 5, 4], Gles.InvalidOperation],
  [[TEXTURE, 1, 0x8b90, 4, 4], Gles.InvalidEnum],
  [[TEXTURE, 1, Gles.Rgba, 4, 4], Gles.InvalidEnum],
  [[0x1234, 1, Sized.Rgba8, 4, 4], Gles.InvalidEnum],
])("glTexStorage2DEXT%j raises 0x%s", (args, error) => {
  const x = storage();
  x.call("BindTexture", TEXTURE, x.generate("Textures"));
  x.call("TexStorage2DEXT", ...args);
  expect(x.error()).toBe(error);
  expect(x.driver("texStorage2D")).toEqual([]);
});

test("glTexStorage2DEXT needs a named texture", () => {
  const x = storage();
  x.call("TexStorage2DEXT", TEXTURE, 1, Sized.Rgba8, 4, 4);
  expect(x.error()).toBe(Gles.InvalidOperation);
});

test("glCopyTextureLevelsAPPLE copies to the levels with the same size", () => {
  const x = storage(),
    source = x.create(4, Sized.Rgba8, 8),
    destination = x.create(2, Sized.Rgba8, 4);
  x.call("CopyTextureLevelsAPPLE", destination, source, 1, 2);
  expect(x.error()).toBe(0);
  expect(x.driver("framebufferTexture2D").map((args) => args.at(-1))).toEqual([1, 0, 2, 1]);
  expect(x.driver("blitFramebuffer").map((args) => args.slice(0, 4))).toEqual([
    [0, 0, 4, 4],
    [0, 0, 2, 2],
  ]);
});

test("glCopyTextureLevelsAPPLE checks its names, levels and formats", () => {
  const x = storage(),
    source = x.create(2, Sized.Rgba8, 4),
    other = x.create(2, Sized.Rgb565, 4),
    small = x.create(1, Sized.Rgba8, 1),
    mutable = x.generate("Textures");
  const copy = (...args: number[]) => {
    x.call("CopyTextureLevelsAPPLE", ...args);
    return x.error();
  };
  expect(copy(0, source, 0, 1)).toBe(Gles.InvalidValue);
  expect(copy(source, source, 2, 1)).toBe(Gles.InvalidValue);
  expect(copy(source, source, 0, 0)).toBe(Gles.InvalidValue);
  expect(copy(other, source, 0, 1)).toBe(Gles.InvalidOperation);
  expect(copy(small, source, 0, 1)).toBe(Gles.InvalidOperation);
  expect(copy(mutable, source, 0, 1)).toBe(Gles.InvalidOperation);
  expect(x.driver("blitFramebuffer")).toEqual([]);
});

const PVRTC_RGB_4 = 0x8c00;
const PVRTC_RGBA_2 = 0x8c03;
test("square PVRTC storage keeps the driver's format and ends at its last level", () => {
  const x = storage({ pvrtc: true });
  x.create(2, PVRTC_RGB_4, 16);
  expect(x.driver("texStorage2D")).toEqual([]);
  expect(x.driver("compressedTexImage2D").map((args) => args.slice(1))).toEqual([
    [0, PVRTC_RGB_4, 16, 16, 0, new Uint8Array(128)],
    [1, PVRTC_RGB_4, 8, 8, 0, new Uint8Array(32)],
  ]);
  const level = (value: number) =>
    x.call("TexParameteri", TEXTURE, TextureParameter.MaxLevel, value);
  level(1000);
  level(0);
  expect(x.driver("texParameteri").map((args) => args.at(-1))).toEqual([1, 1, 0]);
  const upload = (format: number, size: number) =>
    x.call(
      ...(["CompressedTexSubImage2D", TEXTURE, 1, 0, 0, 8, 8, format, size] as const),
      x.put(new Uint8Array(size).fill(1)),
    );
  upload(PVRTC_RGB_4, 32);
  expect(x.driver("compressedTexSubImage2D")).toHaveLength(1);
  expect(x.error()).toBe(0);
  upload(PVRTC_RGBA_2, 32);
  expect(x.error()).toBe(Gles.InvalidOperation);
  x.call(
    "CompressedTexImage2D",
    TEXTURE,
    0,
    PVRTC_RGB_4,
    16,
    16,
    0,
    128,
    x.put(new Uint8Array(128)),
  );
  expect(x.error()).toBe(Gles.InvalidOperation);
});

test("PVRTC storage is decoded where the driver has no PVRTC or the texture is not square", () => {
  const plain = storage(),
    native = storage({ pvrtc: true });
  plain.create(1, PVRTC_RGB_4, 16);
  native.create(1, PVRTC_RGB_4, 16, 8);
  for (const x of [plain, native]) {
    expect(x.driver("texStorage2D")).toHaveLength(1);
    expect(x.driver("compressedTexImage2D")).toEqual([]);
  }
});

test("levels of native PVRTC storage are copied as blocks", () => {
  const x = storage({ pvrtc: true }),
    source = x.create(3, PVRTC_RGB_4, 32),
    blocks = new Uint8Array(128).fill(7);
  x.call(
    ...(["CompressedTexSubImage2D", TEXTURE, 1, 0, 0, 16, 16, PVRTC_RGB_4, 128] as const),
    x.put(blocks),
  );
  const copy = x.create(2, PVRTC_RGB_4, 16),
    next = x.create(1, PVRTC_RGB_4, 16);
  x.call("CopyTextureLevelsAPPLE", copy, source, 1, 2);
  x.call("CopyTextureLevelsAPPLE", next, copy, 0, 1);
  const upload = [TEXTURE, 0, 0, 0, 16, 16, PVRTC_RGB_4, blocks];
  expect(x.driver("compressedTexSubImage2D").slice(1)).toEqual([upload, upload]);
  expect(x.driver("blitFramebuffer")).toEqual([]);
  expect(x.error()).toBe(0);
});
