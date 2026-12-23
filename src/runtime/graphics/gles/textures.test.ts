import { expect, test } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";
import { Sized } from "./texture-formats";
import { Filter, TextureParameter } from "./texture-state";

const TEXTURE = 0x0de1;
const TWO_D = [TEXTURE, 0] as const;

function bound(options: Parameters<typeof guestDriver>[0] = {}) {
  const x = guestDriver(options);
  x.call("BindTexture", TEXTURE, x.generate("Textures"));
  const upload = (format: number, type: number, data: ArrayBufferView, size = [2, 1]) => {
    const [width = 0, height = 0] = size;
    x.call("TexImage2D", ...TWO_D, format, width, height, 0, format, type, x.put(data));
    return x.driver("texImage2D").at(-1);
  };
  return { ...x, upload };
}

test.each([
  [Gles.Bgra, Gles.UnsignedByte, Gles.Rgba, Gles.Rgba, Gles.UnsignedByte],
  [Gles.Rgba, Gles.HalfFloatOes, Sized.Rgba16F, Gles.Rgba, Gles.HalfFloat],
  [Gles.Rgb, Gles.Float, Sized.Rgb32F, Gles.Rgb, Gles.Float],
  [Gles.Luminance, Gles.Float, Sized.Rgba32F, Gles.Rgba, Gles.Float],
  [Gles.Red, Gles.UnsignedByte, Sized.R8, Gles.Red, Gles.UnsignedByte],
  [Gles.Rg, Gles.HalfFloatOes, Sized.Rg16F, Gles.Rg, Gles.HalfFloat],
  [Gles.SrgbAlpha, Gles.UnsignedByte, Sized.Srgb8Alpha8, Gles.Rgba, Gles.UnsignedByte],
  [Gles.DepthComponent, Gles.UnsignedShort, Sized.Depth16, Gles.DepthComponent, Gles.UnsignedShort],
  [Gles.DepthComponent, Gles.UnsignedInt, Sized.Depth24, Gles.DepthComponent, Gles.UnsignedInt],
  [
    Gles.DepthStencil,
    Gles.UnsignedInt248,
    Sized.Depth24Stencil8,
    Gles.DepthStencil,
    Gles.UnsignedInt248,
  ],
])(
  "WebGL 2 stores format 0x%s of type 0x%s",
  (format, type, internal, driverFormat, driverType) => {
    const x = bound();
    x.call("TexImage2D", ...TWO_D, format, 4, 4, 0, format, type, 0);
    expect(x.driver("texImage2D")).toEqual([
      [TEXTURE, 0, internal, 4, 4, 0, driverFormat, driverType, null],
    ]);
    expect(x.error()).toBe(0);
  },
);

test("floating-point luminance and alpha keep their meaning as RGBA", () => {
  const x = bound();
  const luminance = x.upload(Gles.Luminance, Gles.Float, Float32Array.of(0.5, 2));
  expect(luminance?.at(-1)).toEqual(Float32Array.of(0.5, 0.5, 0.5, 1, 2, 2, 2, 1));
  const alpha = x.upload(Gles.Alpha, Gles.HalfFloatOes, Uint16Array.of(0x3800, 0x3c00));
  expect(alpha?.at(-1)).toEqual(Uint16Array.of(0, 0, 0, 0x3800, 0, 0, 0, 0x3c00));
  const both = x.upload(Gles.LuminanceAlpha, Gles.Float, Float32Array.of(0.25, 0.75), [1, 1]);
  expect(both?.at(-1)).toEqual(Float32Array.of(0.25, 0.25, 0.25, 0.75));
});

test("APPLE_rgb_422 shares chroma between the texels of a pair, in either byte order", () => {
  const x = bound();
  // Memory order Cb Y0 Cr Y1, which UNSIGNED_SHORT_8_8 reads as luma in the high byte.
  const texels = [0x30, 10, 0x20, 11, 0x20, 255, 0x30, 255].map((v, i) => (i < 4 ? v : v));
  const expected = Uint8Array.of(0x20, 10, 0x30, 255, 0x20, 11, 0x30, 255);
  const plain = x.upload(Gles.Rgb422, Gles.UnsignedShort88, Uint8Array.from(texels.slice(0, 4)));
  expect(plain?.at(-1)).toEqual(expected);
  const reversed = x.upload(
    Gles.Rgb422,
    Gles.UnsignedShort88Reverse,
    Uint8Array.of(10, 0x30, 11, 0x20),
  );
  expect(reversed?.at(-1)).toEqual(expected);
});

test("an unsupported format is a GL error and not an exception", () => {
  const x = bound({ webgl2: false });
  x.upload(Gles.Red, Gles.UnsignedByte, new Uint8Array(4));
  expect(x.error()).toBe(Gles.InvalidEnum);
  expect(x.driver("texImage2D")).toEqual([]);
});

test("depth textures are sampled unfiltered until a comparison mode is set", () => {
  const x = bound(),
    filters = () => x.driver("texParameteri").filter(([, name]) => name !== 0x884c);
  x.call("TexParameteri", TEXTURE, TextureParameter.MinFilter, Filter.Linear);
  x.upload(Gles.DepthComponent, Gles.UnsignedShort, new Uint16Array(2));
  expect(filters().slice(-2)).toEqual([
    [TEXTURE, TextureParameter.MinFilter, Filter.Nearest],
    [TEXTURE, TextureParameter.MagFilter, Filter.Nearest],
  ]);
  expect(x.integers("GetTexParameteriv", [TEXTURE, TextureParameter.MinFilter])).toEqual([
    Filter.Linear,
  ]);
  x.call("TexParameteri", TEXTURE, TextureParameter.CompareMode, 0x884e);
  expect(filters().slice(-2)).toEqual([
    [TEXTURE, TextureParameter.MinFilter, Filter.Linear],
    [TEXTURE, TextureParameter.MagFilter, Filter.Linear],
  ]);
});

test("texture zero accepts images without appearing as a named texture", () => {
  const x = guestDriver();
  x.call("TexImage2D", ...TWO_D, Gles.Rgba, 1, 1, 0, Gles.Rgba, Gles.UnsignedByte, 0);
  expect(x.driver("createTexture")).toHaveLength(1);
  expect(x.driver("texImage2D")).toHaveLength(1);
  const texture = x.generate("Textures");
  x.call("BindTexture", TEXTURE, texture);
  x.call("BindTexture", TEXTURE, 0);
  expect(x.driver("bindTexture").at(-1)?.[1]).not.toBeNull();
});

test("glReadPixels packs the BGRA orders of EXT_read_format_bgra", () => {
  const x = bound({
    answers: {
      readPixels: (...args) => {
        const data = args.at(-1);
        if (data instanceof Uint8Array) data.set([255, 0x80, 0x10, 0xff]);
      },
    },
  });
  const read = (type: number) => {
    const at = x.put(new Uint8Array(4));
    x.call("ReadPixels", 0, 0, 1, 1, Gles.Bgra, type, at);
    return x.view.getUint32(at, true);
  };
  expect(read(Gles.UnsignedByte)).toBe(0xffff8010);
  expect(read(Gles.UnsignedShort4444Reverse)).toBe(0xff81);
  expect(read(Gles.UnsignedShort1555Reverse)).toBe(0x8000 | (31 << 10) | (16 << 5) | 2);
  x.call("ReadPixels", 0, 0, 1, 1, Gles.Bgra, Gles.Float, 0);
  expect(x.error()).toBe(Gles.InvalidEnum);
});
