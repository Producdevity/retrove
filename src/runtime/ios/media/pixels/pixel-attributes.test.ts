import { expect, test } from "vite-plus/test";
import type { MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";
import { code, constantText, dictionary, guestMedia } from "../testing/test-host";

const RESOLVE = "_CVPixelBufferCreateResolvedAttributesDictionary";
type Values = Readonly<Record<string, number | readonly number[] | string>>;

/** Buffer attributes by the short names of their keys. */
async function attributes(x: MediaFixture, values: Values): Promise<number> {
  const entries: Record<string, number> = {};
  for (const [name, value] of Object.entries(values)) {
    const key = await constantText(x, `kCVPixelBuffer${name}Key`);
    if (typeof value === "string") entries[key] = await dictionary(x, { [value]: await x.str("") });
    else if (typeof value === "number") entries[key] = await x.number(value);
    else entries[key] = await x.array(await Promise.all(value.map((item) => x.number(item))));
  }
  return dictionary(x, entries);
}
const [BGRA, VIDEO, FULL] = [code("BGRA"), code("420v"), code("420f")] as const;

test("resolved attributes satisfy every dictionary", async (t) => {
  const x = await guestMedia(t);
  const resolve = async (...all: Values[]) => {
    const list = await Promise.all(all.map((values) => attributes(x, values)));
    return x.create(RESOLVE, 0, await x.array(list));
  };
  const resolved = await resolve(
    ...[
      { Width: 64, BytesPerRowAlignment: 16, PixelFormatType: [BGRA, VIDEO, FULL] },
      { Width: 64, BytesPerRowAlignment: 64, PixelFormatType: [FULL, BGRA] },
      { Height: 32, ExtendedPixelsLeft: 4, IOSurfaceProperties: "one" },
      { ExtendedPixelsLeft: 2, IOSurfaceProperties: "two", OpenGLESCompatibility: 1 },
    ],
  );
  const value = async (name: string) =>
    x.send(resolved, "objectForKey:", x.constant(`kCVPixelBuffer${name}Key`));
  const number = async (name: string) => (await x.send(await value(name), "intValue")) >>> 0;
  expect(await number("Width")).toBe(64);
  expect(await number("Height")).toBe(32);
  expect(await number("BytesPerRowAlignment")).toBe(64);
  expect(await number("ExtendedPixelsLeft")).toBe(4);
  expect(await number("OpenGLESCompatibility")).toBe(1);
  expect(await x.send(await value("IOSurfaceProperties"), "count")).toBe(2);
  const formats = await x.list(await value("PixelFormatType"));
  expect(formats).toHaveLength(2);
  expect(x.retains(resolved)).toBe(1);
  expect(await resolve({ Width: 64 }, { Width: 65 })).toBe(-6682);
  expect(await resolve({ PixelFormatType: BGRA }, { PixelFormatType: [VIDEO, FULL] })).toBe(-6682);
  expect(await x.send(await resolve(), "count")).toBe(0);
  expect(await x.status(RESOLVE, 0, 0, 0)).toBe(-6661);
});

test("a pixel buffer is compared with attributes", async (t) => {
  const x = await guestMedia(t),
    buffer = await x.create("_CVPixelBufferCreate", 0, 64, 32, BGRA, 0);
  const fits = async (values: Values) =>
    x.f("_CVPixelBufferIsCompatibleWithAttributes", buffer, await attributes(x, values));
  expect(await fits({ Width: 64, Height: 32, PixelFormatType: [VIDEO, BGRA] })).toBe(1);
  expect(await fits({ BytesPerRowAlignment: 4 })).toBe(1);
  expect(await fits({ Width: 65 })).toBe(0);
  expect(await fits({ PixelFormatType: VIDEO })).toBe(0);
  expect(await fits({ ExtendedPixelsRight: 8 })).toBe(0);
  expect(await x.f("_CVPixelBufferIsCompatibleWithAttributes", buffer, 0)).toBe(1);
  expect(await x.f("_CVPixelBufferIsCompatibleWithAttributes", 0, 0)).toBe(0);
});

test("buffers are not backed by an IOSurface", async (t) => {
  const x = await guestMedia(t),
    out = x.words(7);
  const buffer = await x.create("_CVPixelBufferCreate", 0, 8, 8, BGRA, 0);
  expect(await x.f("_CVPixelBufferGetIOSurface", buffer)).toBe(0);
  expect(await x.status("_CVPixelBufferCreateWithIOSurface", 0, buffer, 0, out)).toBe(-6661);
  expect(x.read(out)).toBe(0);
});

test("pixel formats are described, and an app can add its own", async (t) => {
  const x = await guestMedia(t);
  const field = async (description: number, name: string) =>
    x.send(description, "objectForKey:", x.constant(`kCVPixelFormat${name}`));
  const number = async (description: number, name: string) =>
    x.send(await field(description, name), "intValue");
  const describe = async (format: number) =>
    Number(await x.f("_CVPixelFormatDescriptionCreateWithPixelFormatType", 0, format));
  const color = await describe(BGRA);
  expect([
    await number(color, "BitsPerBlock"),
    await number(color, "BlockWidth"),
    await number(color, "ContainsAlpha"),
    await number(color, "OpenGLType"),
  ]).toEqual([32, 1, 1, 0x1401]);
  const planes = await x.list(await field(await describe(VIDEO), "Planes")),
    [luma = 0, chroma = 0] = planes;
  expect(await number(luma, "BitsPerBlock")).toBe(8);
  expect(await number(chroma, "BitsPerBlock")).toBe(16);
  expect(await number(chroma, "HorizontalSubsampling")).toBe(2);
  const all = Number(await x.f("_CVPixelFormatDescriptionArrayCreateWithAllPixelFormatTypes", 0));
  const count = await x.send(all, "count");
  const own = code("RtOw");
  expect(await describe(own)).toBe(0);
  expect(await x.create("_CVPixelBufferCreate", 0, 10, 4, own, 0)).toBe(-6680);
  const bits = await constantText(x, "kCVPixelFormatBitsPerBlock"),
    entries = await dictionary(x, { [bits]: await x.number(24) });
  await x.f("_CVPixelFormatDescriptionRegisterDescriptionWithPixelFormatType", entries, own);
  expect(await number(await describe(own), "BitsPerBlock")).toBe(24);
  const buffer = await x.create("_CVPixelBufferCreate", 0, 10, 4, own, 0);
  expect(await x.f("_CVPixelBufferGetBytesPerRow", buffer)).toBeGreaterThanOrEqual(30);
  const more = Number(await x.f("_CVPixelFormatDescriptionArrayCreateWithAllPixelFormatTypes", 0));
  expect(await x.send(more, "count")).toBe(count + 1);
});
