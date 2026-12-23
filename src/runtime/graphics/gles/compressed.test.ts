import { expect, test, vi } from "vite-plus/test";
import { Gles } from "./constants";
import { PALETTE_FORMATS } from "./palette-textures";
import { guestDriver } from "./test-driver";

const TEXTURE = 0x0de1;
const RGBA_4 = 0x8c02;
const RGB_2 = 0x8c01;
const SRGB_ALPHA_4 = 0x8a57;

function compressed({ native = true, api = 2 } = {}) {
  const x = guestDriver({ api, answers: { getExtension: () => (native ? {} : null) } });
  x.call("BindTexture", TEXTURE, x.generate("Textures"));
  const image = (level: number, format: number, width: number, height: number, size: number) =>
    x.call(
      "CompressedTexImage2D",
      TEXTURE,
      level,
      format,
      width,
      height,
      0,
      size,
      x.put(new Uint8Array(size)),
    );
  return { ...x, image };
}

test("square PVRTC goes to the driver, with each mip level padded to whole blocks", async () => {
  const x = compressed();
  await x.image(0, RGBA_4, 16, 16, 128);
  await x.image(1, RGBA_4, 8, 8, 32);
  await x.image(2, RGBA_4, 4, 4, 32);
  await x.image(0, RGB_2, 8, 8, 32);
  expect(x.driver("compressedTexImage2D").map((args) => args[1])).toEqual([0, 1, 2, 0]);
  expect(x.driver("texImage2D")).toEqual([]);
  expect(x.error()).toBe(0);
});

test("non-square and sRGB PVRTC are decoded, and so is every further level", async () => {
  const x = compressed();
  await x.image(0, RGBA_4, 16, 8, 64);
  await x.image(3, RGBA_4, 2, 1, 32);
  await x.image(4, RGBA_4, 1, 1, 32);
  await x.image(0, SRGB_ALPHA_4, 8, 8, 32);
  expect(x.driver("compressedTexImage2D")).toEqual([]);
  expect(x.driver("texImage2D").map((args) => args.slice(1, 5))).toEqual([
    [0, Gles.Rgba, 16, 8],
    [3, Gles.Rgba, 2, 1],
    [4, Gles.Rgba, 1, 1],
    [0, 0x8c43, 8, 8],
  ]);
});

test("PVRTC sizes that do not fit are GL errors", async () => {
  const x = compressed();
  await x.image(0, RGBA_4, 12, 8, 48);
  expect(x.error()).toBe(Gles.InvalidValue);
  await x.image(0, RGBA_4, 8, 8, 31);
  expect(x.error()).toBe(Gles.InvalidValue);
  await x.image(0, 0x1234, 8, 8, 32);
  expect(x.error()).toBe(Gles.InvalidEnum);
});

test("a PVRTC sub-image must replace a whole level", async () => {
  const x = compressed();
  await x.image(0, RGBA_4, 16, 16, 128);
  const data = x.put(new Uint8Array(128));
  const sub = (x0: number, width: number, size: number) =>
    x.call("CompressedTexSubImage2D", TEXTURE, 0, x0, 0, width, 16, RGBA_4, size, data);
  await sub(8, 8, 64);
  expect(x.error()).toBe(Gles.InvalidOperation);
  await sub(0, 16, 128);
  expect(x.driver("compressedTexSubImage2D")).toHaveLength(1);
  expect(x.error()).toBe(0);
});

test("a paletted texture brings its mip levels, high nibble first", () => {
  const x = compressed({ api: 1 }),
    [rgb = 0] = PALETTE_FORMATS;
  const data = new Uint8Array(16 * 3 + 2 + 1);
  data.set([1, 2, 3, 4, 5, 6], 0);
  data.set([0x01, 0x10, 0x10], 48);
  const upload = (level: number, size: number) =>
    x.call("CompressedTexImage2D", TEXTURE, level, rgb, 2, 2, 0, size, x.put(data));
  upload(-1, data.length);
  expect(x.driver("texImage2D").map((args) => [args[1], args.at(-1)])).toEqual([
    [0, Uint8Array.of(1, 2, 3, 4, 5, 6, 4, 5, 6, 1, 2, 3)],
    [1, Uint8Array.of(4, 5, 6)],
  ]);
  upload(1, data.length);
  expect(x.error()).toBe(Gles.InvalidValue);
  upload(0, data.length);
  expect(x.error()).toBe(Gles.InvalidValue);
  x.use(2);
  upload(0, 50);
  expect(x.error()).toBe(Gles.InvalidEnum);
});

test("a texture that changes while the decoder loads takes nothing from memory again", async () => {
  vi.resetModules();
  const { guestDriver: fresh } = await import("./test-driver"),
    x = fresh({ answers: { getExtension: () => null } }),
    data = x.put(new Uint8Array(32));
  const upload = () => {
    const texture = x.generate("Textures");
    x.call("BindTexture", TEXTURE, texture);
    return {
      texture,
      done: x.call("CompressedTexImage2D", TEXTURE, 0, RGBA_4, 8, 8, 0, 32, data),
    };
  };
  const kept = upload(),
    deleted = upload();
  expect(kept.done).toBeInstanceOf(Promise);
  x.memory.fill(255, data, data + 32);
  x.call("DeleteTextures", 1, x.put(Uint32Array.of(deleted.texture)));
  await Promise.all([kept.done, deleted.done]);
  expect(x.driver("texImage2D").map((args) => args.at(-1))).toEqual([new Uint8Array(256)]);
});
