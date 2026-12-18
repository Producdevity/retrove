import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { describeImage, frameProperties } from "./describe";
import { decodeGif } from "./gif";
import { parseJpeg } from "./jpeg";
import { encodeJpeg } from "./jpeg-encoder";
import { encodePng, parsePng } from "./png";
import { fitWithin, orient } from "./raster";
import { sniffImageType } from "./sniff";
import { readTiff } from "./tiff";
import { metadataDictionaries } from "./exif";

const gradient = (width: number, height: number): Uint8ClampedArray => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      rgba.set([x * 7, y * 11, (x * y) % 256, x < 3 ? 120 : 255], at);
    }
  return rgba;
};
const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
function inflatePng(png: Uint8Array, width: number, height: number): Uint8Array {
  const parts: Buffer[] = [];
  let at = 8;
  while (at < png.length) {
    const length = new DataView(png.buffer, png.byteOffset + at).getUint32(0);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IDAT") parts.push(Buffer.from(png.subarray(at + 8, at + 8 + length)));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x] ?? 0;
      const left = x >= 4 ? (out[y * stride + x - 4] ?? 0) : 0;
      const up = y ? (out[(y - 1) * stride + x] ?? 0) : 0;
      const upLeft = y && x >= 4 ? (out[(y - 1) * stride + x - 4] ?? 0) : 0;
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
      out[y * stride + x] = (value + predictor) & 255;
    }
  }
  return out;
}

describe("PNG", () => {
  const width = 19,
    height = 13;
  const rgba = gradient(width, height);
  const png = encodePng({
    width,
    height,
    rgba,
    alpha: true,
    dpi: [144, 144],
    text: { Title: "Sunset", Author: "Ada" },
  });
  it("round-trips pixels through zlib", () => {
    expect(Array.from(inflatePng(png, width, height))).toEqual(Array.from(rgba));
  });
  it("reports header, density and text", () => {
    expect(sniffImageType(png)).toBe("public.png");
    const info = parsePng(png);
    expect(info?.header).toMatchObject({ width, height, depth: 8, hasAlpha: true });
    expect(info?.text["Title"]).toBe("Sunset");
    const facts = describeImage(png);
    expect(facts?.image).toMatchObject({ PixelWidth: width });
    expect(facts?.image["DPIWidth"]).toBeCloseTo(144, 1);
    expect(facts?.image["{PNG}"]).toMatchObject({
      Title: "Sunset",
      Author: "Ada",
      XPixelsPerMeter: 5669,
    });
  });
  it("stores opaque images as RGB", () => {
    const opaque = encodePng({ width, height, rgba, alpha: false });
    expect(parsePng(opaque)?.header.hasAlpha).toBe(false);
  });
});

describe("JPEG", () => {
  const width = 37,
    height = 21;
  const rgba = gradient(width, height);
  const jpeg = encodeJpeg({
    width,
    height,
    rgba,
    quality: 0.8,
    background: [255, 255, 255],
    dpi: [150, 150],
    orientation: 6,
  });
  it("writes a decodable frame header with density", () => {
    expect(sniffImageType(jpeg)).toBe("public.jpeg");
    const info = parseJpeg(jpeg);
    expect(info?.header).toMatchObject({ width, height, depth: 8, colorModel: "RGB" });
    expect(info?.jfif).toMatchObject({ units: 1, xDensity: 150 });
    expect(jpeg.at(-2)).toBe(0xff);
    expect(jpeg.at(-1)).toBe(0xd9);
  });
  it("embeds the orientation as Exif", () => {
    const facts = describeImage(jpeg);
    expect(facts?.orientation).toBe(6);
    expect(facts?.image).toMatchObject({ Orientation: 6, DPIWidth: 150 });
    expect(facts?.image["{TIFF}"]).toMatchObject({ Orientation: 6 });
  });
  it("compresses lower quality into fewer bytes", () => {
    const small = encodeJpeg({ width, height, rgba, quality: 0.1, background: [0, 0, 0] });
    const large = encodeJpeg({ width, height, rgba, quality: 1, background: [0, 0, 0] });
    expect(small.length).toBeLessThan(large.length);
  });
});

describe("TIFF and Exif tags", () => {
  const word = (value: number): number[] => [value >> 8, value & 255];
  const long = (value: number): number[] => [...word(value >> 16), ...word(value & 0xffff)];
  const entry = (tag: number, type: number, count: number, value: number[]): number[] => [
    ...word(tag),
    ...word(type),
    ...long(count),
    ...value,
  ];
  it("reads big-endian entries, version digits and GPS coordinates", () => {
    const exifAt = 8 + 2 + 12 * 3 + 4;
    const gpsAt = exifAt + 2 + 12 + 4;
    const gpsData = gpsAt + 2 + 12 * 2 + 4;
    const ascii = [...word(0x4e00)]; // "N"
    const tiff = Uint8Array.from([
      0x4d,
      0x4d,
      0,
      42,
      ...long(8),
      ...word(3),
      ...entry(0x0112, 3, 1, [...word(3), 0, 0]),
      ...entry(0x8769, 4, 1, long(exifAt)),
      ...entry(0x8825, 4, 1, long(gpsAt)),
      ...long(0),
      ...word(1),
      ...entry(0x9000, 7, 4, [0x30, 0x32, 0x32, 0x31]),
      ...long(0),
      ...word(2),
      ...entry(0x0001, 2, 2, [...ascii, 0, 0]),
      ...entry(0x0002, 5, 3, long(gpsData)),
      ...long(0),
      ...long(52),
      ...long(1),
      ...long(30),
      ...long(1),
      ...long(0),
      ...long(1),
    ]);
    const tags = readTiff(tiff);
    if (!tags) throw new Error("not TIFF");
    const dictionaries = metadataDictionaries(tags);
    expect(dictionaries.orientation).toBe(3);
    expect(dictionaries.exif["ExifVersion"]).toEqual([2, 2, 1]);
    expect(dictionaries.gps).toMatchObject({ LatitudeRef: "N", Latitude: 52.5 });
  });
  it("rejects data that is not TIFF", () => {
    expect(readTiff(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8))).toBeUndefined();
  });
});

function lzwPack(indices: number[], codeSize: number): number[] {
  const clear = 1 << codeSize,
    end = clear + 1;
  const bits: number[] = [];
  let size = codeSize + 1,
    next = end + 1,
    first = true;
  const push = (code: number): void => {
    for (let bit = 0; bit < size; bit++) bits.push((code >> bit) & 1);
  };
  push(clear);
  for (const index of indices) {
    push(index);
    if (first) first = false;
    else {
      next++;
      if (next === 1 << size && size < 12) size++;
    }
  }
  push(end);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8)
    bytes.push(bits.slice(at, at + 8).reduce((byte, bit, position) => byte | (bit << position), 0));
  return bytes;
}
function gif(frames: { indices: number[]; delay: number }[]): Uint8Array {
  const body: number[] = [];
  for (const frame of frames) {
    const data = lzwPack(frame.indices, 2);
    body.push(0x21, 0xf9, 4, 0x04, frame.delay & 255, frame.delay >> 8, 0, 0);
    body.push(0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, data.length, ...data, 0);
  }
  return Uint8Array.from([
    ...Array.from("GIF89a", (c) => c.charCodeAt(0)),
    2,
    0,
    2,
    0,
    0x81,
    0,
    0,
    255,
    0,
    0,
    0,
    255,
    0,
    0,
    0,
    255,
    255,
    255,
    255,
    0x21,
    0xff,
    11,
    ...Array.from("NETSCAPE2.0", (c) => c.charCodeAt(0)),
    3,
    1,
    5,
    0,
    0,
    ...body,
    0x3b,
  ]);
}
describe("GIF", () => {
  const file = gif([
    { indices: [0, 1, 2, 3], delay: 0 },
    { indices: [3, 2, 1, 0], delay: 25 },
  ]);
  it("decodes frames and timing", () => {
    const image = decodeGif(file);
    expect(image).toMatchObject({ width: 2, height: 2, frames: 2, loopCount: 5 });
    expect(Array.from(image?.decoded[0]?.rgba ?? [])).toEqual([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
    ]);
    expect(image?.decoded[0]?.delay).toBe(0.1);
    expect(image?.decoded[0]?.unclampedDelay).toBe(0);
    expect(image?.decoded[1]?.delay).toBe(0.25);
  });
  it("describes per-frame delay and loop count", () => {
    const facts = describeImage(file);
    expect(facts?.frameCount).toBe(2);
    expect(facts?.container["{GIF}"]).toEqual({ LoopCount: 5 });
    if (!facts) throw new Error("not GIF");
    expect(frameProperties(facts, 1)["{GIF}"]).toMatchObject({
      DelayTime: 0.25,
      UnclampedDelayTime: 0.25,
    });
  });
  it("rejects truncated compressed data", () => {
    expect(decodeGif(file.subarray(0, 40))).toBeUndefined();
  });
});

describe("raster helpers", () => {
  const raster = {
    width: 3,
    height: 2,
    rgba: Uint8ClampedArray.from(Array.from({ length: 6 }, (_, i) => [i, 0, 0, 255]).flat()),
  };
  const reds = (r: { rgba: Uint8ClampedArray }): number[] =>
    Array.from(r.rgba).filter((_, i) => i % 4 === 0);
  it("applies EXIF orientations", () => {
    expect(reds(orient(raster, 2))).toEqual([2, 1, 0, 5, 4, 3]);
    expect(reds(orient(raster, 3))).toEqual([5, 4, 3, 2, 1, 0]);
    const right = orient(raster, 6);
    expect([right.width, right.height]).toEqual([2, 3]);
    expect(reds(right)).toEqual([3, 0, 4, 1, 5, 2]);
    expect(reds(orient(raster, 8))).toEqual([2, 5, 1, 4, 0, 3]);
    expect(reds(orient(raster, 5))).toEqual([0, 3, 1, 4, 2, 5]);
    expect(orient(raster, 1)).toBe(raster);
  });
  it("shrinks to a maximum side without enlarging", () => {
    const wide = { width: 8, height: 4, rgba: new Uint8ClampedArray(8 * 4 * 4).fill(200) };
    const small = fitWithin(wide, 4);
    expect([small.width, small.height]).toEqual([4, 2]);
    expect(small.rgba[0]).toBe(200);
    expect(fitWithin(wide, 100)).toBe(wide);
  });
});
