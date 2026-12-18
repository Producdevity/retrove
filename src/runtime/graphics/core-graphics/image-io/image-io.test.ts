import { describe, expect, it } from "vite-plus/test";
import { encodePng } from "../../../formats/image/png";
import { sniffImageType } from "../../../formats/image/sniff";
import { ImageType, type Raster } from "../../../formats/image/types";
import type { ImageIoHost, ImageIoPlatform } from "./host";
import { imageIo } from "./index";
import { ImageStatus } from "./source";

type Words = readonly number[];
const args =
  (...words: Words) =>
  (index: number) =>
    words[index] ?? 0;
const SIDE = 4;
const raster = (width: number, height: number): Raster => ({
  width,
  height,
  rgba: Uint8ClampedArray.from({ length: width * height * SIDE }, (_, index) =>
    index % SIDE === SIDE - 1 ? 255 : (index * 7) % 256,
  ),
});
const png = (width: number, height: number): Uint8Array => {
  const { rgba } = raster(width, height);
  return encodePng({ width, height, rgba, alpha: false });
};

function setup() {
  let next = 0x1000;
  const objects = new Map<number, unknown>();
  const store = (value: unknown): number => {
    next += SIDE;
    objects.set(next, value);
    return next;
  };
  const images = new Map<number, Raster>();
  const host: ImageIoHost = {
    entries: (pointer) => {
      const value = objects.get(pointer);
      return typeof value === "object" && value && !(value instanceof Uint8Array)
        ? Object.entries(value).map(([key, item]) => [key, store(item)] as const)
        : [];
    },
    value: (pointer) => objects.get(pointer),
    dataBytes: (pointer) => {
      const value = objects.get(pointer);
      return value instanceof Uint8Array ? value : undefined;
    },
    appendData: (pointer, bytes) => {
      const value = objects.get(pointer);
      if (!(value instanceof Uint8Array)) return false;
      objects.set(pointer, Uint8Array.from([...value, ...bytes]));
      return true;
    },
    retain: () => undefined,
    release: () => undefined,
    create: store,
    constant: store,
    writeFile: () => Promise.resolve(true),
  };
  const platform: ImageIoPlatform = {
    host,
    memory: {
      allocate: () => {
        next += SIDE;
        return next;
      },
      free: () => undefined,
    },
    image: (pointer) => images.get(pointer),
    createImage: (value) => {
      next += SIDE;
      images.set(next, value);
      return next;
    },
    color: () => [0, 0, 0],
    providerBytes: () => undefined,
    readFile: () => Promise.resolve(undefined),
    urlPath: () => Promise.resolve(null),
    decode: (bytes) =>
      Promise.resolve(
        sniffImageType(bytes) === ImageType.Png ? raster(SIDE * SIDE, SIDE * SIDE) : undefined,
      ),
  };
  return { io: imageIo(platform), objects, store, images, next: () => next };
}
const call = async (
  imports: Record<string, (a: (index: number) => number) => unknown>,
  name: string,
  ...words: Words
) => {
  const fn = imports[name];
  if (!fn) throw new Error(name);
  return fn(args(...words));
};

describe("CGImageSource", () => {
  it("reads a PNG's type, count, properties and pixels", async () => {
    const { io, objects, store, images } = setup();
    const data = store(png(SIDE * SIDE, SIDE));
    const source = Number(await call(io.imports, "_CGImageSourceCreateWithData", data, 0));
    expect(source).not.toBe(0);
    expect(await call(io.imports, "_CGImageSourceGetCount", source)).toBe(1);
    expect(objects.get(Number(await call(io.imports, "_CGImageSourceGetType", source)))).toBe(
      ImageType.Png,
    );
    expect(await call(io.imports, "_CGImageSourceGetStatus", source)).toBe(ImageStatus.Complete);
    const properties = objects.get(
      Number(await call(io.imports, "_CGImageSourceCopyPropertiesAtIndex", source, 0, 0)),
    );
    expect(properties).toMatchObject({ PixelWidth: SIDE * SIDE, PixelHeight: SIDE });
    const image = Number(await call(io.imports, "_CGImageSourceCreateImageAtIndex", source, 0, 0));
    expect(images.get(image)?.width).toBe(SIDE * SIDE);
    expect(await call(io.imports, "_CGImageSourceCreateImageAtIndex", source, 1, 0)).toBe(0);
  });

  it("makes thumbnails no larger than the maximum and never upscales", async () => {
    const { io, store, images } = setup();
    const source = Number(
      await call(io.imports, "_CGImageSourceCreateWithData", store(png(SIDE, SIDE)), 0),
    );
    const make = async (size: number) => {
      const options = store({
        kCGImageSourceThumbnailMaxPixelSize: size,
        kCGImageSourceCreateThumbnailFromImageAlways: true,
      });
      return Number(
        await call(io.imports, "_CGImageSourceCreateThumbnailAtIndex", source, 0, options),
      );
    };
    expect(images.get(await make(SIDE / 2))).toMatchObject({ width: SIDE / 2, height: SIDE / 2 });
    expect(images.get(await make(SIDE * SIDE * SIDE))).toMatchObject({
      width: SIDE * SIDE,
      height: SIDE * SIDE,
    });
    const none = store({ kCGImageSourceThumbnailMaxPixelSize: SIDE });
    expect(await call(io.imports, "_CGImageSourceCreateThumbnailAtIndex", source, 0, none)).toBe(0);
  });

  it("follows incremental data from header to complete", async () => {
    const { io, store } = setup();
    const bytes = png(SIDE, SIDE);
    const source = Number(await call(io.imports, "_CGImageSourceCreateIncremental", 0));
    expect(await call(io.imports, "_CGImageSourceGetStatus", source)).toBe(
      ImageStatus.ReadingHeader,
    );
    await call(io.imports, "_CGImageSourceUpdateData", source, store(bytes.slice(0, SIDE)), 0);
    expect(await call(io.imports, "_CGImageSourceGetStatus", source)).toBe(
      ImageStatus.ReadingHeader,
    );
    await call(io.imports, "_CGImageSourceUpdateData", source, store(bytes), 1);
    expect(await call(io.imports, "_CGImageSourceGetStatus", source)).toBe(ImageStatus.Complete);
    expect(await call(io.imports, "_CGImageSourceGetCount", source)).toBe(1);
  });

  it("reports unknown data and rejects NULL", async () => {
    const { io, store } = setup();
    const source = Number(
      await call(
        io.imports,
        "_CGImageSourceCreateWithData",
        store(Uint8Array.from({ length: SIDE * SIDE }, () => 1)),
        0,
      ),
    );
    expect(await call(io.imports, "_CGImageSourceGetStatus", source)).toBe(ImageStatus.UnknownType);
    expect(await call(io.imports, "_CGImageSourceGetCount", source)).toBe(0);
    expect(await call(io.imports, "_CGImageSourceGetType", source)).toBe(0);
    expect(await call(io.imports, "_CGImageSourceCreateWithData", 0, 0)).toBe(0);
  });
});

describe("CGImageDestination", () => {
  const write = async (type: string, options: object) => {
    const { io, store, images, objects } = setup();
    const target = store(new Uint8Array());
    const destination = Number(
      await call(io.imports, "_CGImageDestinationCreateWithData", target, store(type), 1, 0),
    );
    const image = images.size + 1;
    images.set(image, raster(SIDE * 2, SIDE * 2));
    await call(io.imports, "_CGImageDestinationAddImage", destination, image, store(options));
    const done = await call(io.imports, "_CGImageDestinationFinalize", destination);
    return { done, bytes: objects.get(target), destination, io, store };
  };
  it("writes PNG and JPEG bytes", async () => {
    const png = await write(ImageType.Png, {});
    expect(png.done).toBe(1);
    expect(png.bytes instanceof Uint8Array && sniffImageType(png.bytes)).toBe(ImageType.Png);
    const jpeg = await write(ImageType.Jpeg, { kCGImageDestinationLossyCompressionQuality: 0.5 });
    expect(jpeg.bytes instanceof Uint8Array && sniffImageType(jpeg.bytes)).toBe(ImageType.Jpeg);
  });
  it("refuses unsupported types and a second finalize", async () => {
    const gif = await write("com.compuserve.gif", {});
    expect(gif.destination).toBe(0);
    const png = await write(ImageType.Png, {});
    expect(await call(png.io.imports, "_CGImageDestinationFinalize", png.destination)).toBe(0);
  });
  it("fails to finalize without the promised images", async () => {
    const { io, store } = setup();
    const destination = Number(
      await call(
        io.imports,
        "_CGImageDestinationCreateWithData",
        store(new Uint8Array()),
        store(ImageType.Png),
        1,
        0,
      ),
    );
    expect(await call(io.imports, "_CGImageDestinationFinalize", destination)).toBe(0);
  });
});
