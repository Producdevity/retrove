import type { RasterImage } from "../../core-graphics/bitmap-context";
import { ImageComponents } from "../../core-graphics/image-metadata";
import type { PdfDocument } from "../file/document";
import { Fields, numberItems, type PdfStream } from "../file/objects";
import { CMYK, colorSpace, GRAY, spaceOfCount, type ColorSpace } from "./color-spaces";

export type DecodeImage = (bytes: Uint8Array) => Promise<RasterImage | undefined>;
const COLOR_MAXIMUM = 255;
const BYTE_BITS = 8;
const MAX_PIXELS = 0x400_0000;
const DEPTHS: ReadonlySet<string> = new Set(["1", "2", "4", "8", "16"]);
const PAIR = 2;
const ALPHA = 3;
const GREEN = 1;
const BLUE = 2;

interface Layout {
  readonly width: number;
  readonly height: number;
  readonly bits: number;
  readonly components: number;
}
/** Calls `use` with the raw samples of each pixel, which it must not keep. */
function eachPixel(
  data: Uint8Array,
  { width, height, bits, components }: Layout,
  use: (samples: readonly number[], pixel: number) => void,
): void {
  const rowBytes = Math.ceil((width * components * bits) / BYTE_BITS),
    samples = Array.from({ length: components }, () => 0),
    mask = (1 << bits) - 1;
  for (let y = 0; y < height; y++) {
    const start = y * rowBytes;
    for (let x = 0; x < width; x++) {
      for (let component = 0; component < components; component++) {
        const index = x * components + component;
        if (bits === BYTE_BITS) samples[component] = data[start + index] ?? 0;
        else if (bits > BYTE_BITS)
          samples[component] =
            ((data[start + index + index] ?? 0) << BYTE_BITS) |
            (data[start + index + index + 1] ?? 0);
        else {
          const at = index * bits,
            byte = data[start + Math.floor(at / BYTE_BITS)] ?? 0;
          samples[component] = (byte >> (BYTE_BITS - bits - (at % BYTE_BITS))) & mask;
        }
      }
      use(samples, y * width + x);
    }
  }
}

function colored(
  data: Uint8Array,
  layout: Layout,
  space: ColorSpace,
  decode: readonly number[],
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(layout.width * layout.height * ImageComponents.RGBA);
  const highest = (1 << layout.bits) - 1;
  const lows = Array.from({ length: layout.components }, (_, index) => decode[index * PAIR] ?? 0),
    spans = lows.map((low, index) => ((decode[index * PAIR + 1] ?? 1) - low) / highest);
  const values = [...lows];
  let last: number[] = [],
    color: readonly number[] = [];
  eachPixel(data, layout, (samples, pixel) => {
    // Neighbouring pixels are often alike, and conversions can be slow.
    if (last.length !== samples.length || samples.some((sample, index) => sample !== last[index])) {
      samples.forEach((sample, index) => {
        values[index] = (lows[index] ?? 0) + sample * (spans[index] ?? 0);
      });
      last = [...samples];
      color = space.rgb(values);
    }
    const at = pixel * ImageComponents.RGBA;
    rgba[at] = (color[0] ?? 0) * COLOR_MAXIMUM;
    rgba[at + GREEN] = (color[GREEN] ?? 0) * COLOR_MAXIMUM;
    rgba[at + BLUE] = (color[BLUE] ?? 0) * COLOR_MAXIMUM;
    rgba[at + ALPHA] = COLOR_MAXIMUM;
  });
  return rgba;
}

interface Plane {
  readonly width: number;
  readonly height: number;
  /** One alpha byte per pixel. */
  readonly values: Uint8ClampedArray;
}
/** Puts a mask over an image, growing the image to the mask's size when that is larger. */
function masked(image: RasterImage, mask: Plane): RasterImage {
  const width = Math.max(image.width, mask.width),
    height = Math.max(image.height, mask.height);
  if (width * height > MAX_PIXELS) return image;
  const rgba = new Uint8ClampedArray(width * height * ImageComponents.RGBA);
  for (let y = 0; y < height; y++) {
    const imageRow = Math.floor((y * image.height) / height) * image.width,
      maskRow = Math.floor((y * mask.height) / height) * mask.width;
    for (let x = 0; x < width; x++) {
      const from = (imageRow + Math.floor((x * image.width) / width)) * ImageComponents.RGBA,
        to = (y * width + x) * ImageComponents.RGBA;
      for (let channel = 0; channel < ALPHA; channel++)
        rgba[to + channel] = image.rgba[from + channel] ?? 0;
      rgba[to + ALPHA] = mask.values[maskRow + Math.floor((x * mask.width) / width)] ?? 0;
    }
  }
  return { width, height, rgba };
}

/** Reads the pictures of a document; inline images come with their names written out. */
export class ImageReader {
  constructor(
    private readonly document: PdfDocument,
    private readonly decodeFile: DecodeImage,
  ) {}

  /** The pixels of an image; undefined when it is damaged or in a format that is not here. */
  async read(stream: PdfStream, resources: Fields): Promise<RasterImage | undefined> {
    const fields = new Fields(this.document, stream.dictionary);
    if (fields.flag("ImageMask", "IM")) return this.stencil(stream, fields);
    const image = await this.pixels(stream, fields, resources);
    if (!image) return undefined;
    const soft = fields.stream("SMask");
    if (soft) {
      const plane = await this.luminance(soft, resources);
      return plane ? masked(image, plane) : image;
    }
    const mask = fields.stream("Mask"),
      stencil = mask && this.stencil(mask, new Fields(this.document, mask.dictionary));
    if (!stencil) return image;
    return masked(image, {
      width: stencil.width,
      height: stencil.height,
      values: stencil.rgba.filter((_, index) => index % ImageComponents.RGBA === ALPHA),
    });
  }

  private size(fields: Fields): { width: number; height: number } | undefined {
    const width = fields.number("Width", "W") ?? 0,
      height = fields.number("Height", "H") ?? 0;
    return width > 0 && height > 0 && width * height <= MAX_PIXELS
      ? { width: Math.floor(width), height: Math.floor(height) }
      : undefined;
  }
  /** An image mask: opaque where the fill color goes. */
  private stencil(stream: PdfStream, fields: Fields): RasterImage | undefined {
    const size = this.size(fields),
      data = this.document.data(stream);
    if (!size || data?.format !== "raw") return undefined;
    const painted = fields.numbers("Decode", "D")?.[0] === 1 ? 1 : 0;
    const rgba = new Uint8ClampedArray(size.width * size.height * ImageComponents.RGBA);
    eachPixel(data.bytes, { ...size, bits: 1, components: 1 }, ([sample], pixel) => {
      if (sample === painted) rgba[pixel * ImageComponents.RGBA + ALPHA] = COLOR_MAXIMUM;
    });
    return { ...size, rgba, isMask: true };
  }
  private async pixels(
    stream: PdfStream,
    fields: Fields,
    resources: Fields,
  ): Promise<RasterImage | undefined> {
    const data = this.document.data(stream),
      size = this.size(fields);
    if (!data || !size) return undefined;
    const decode = fields.numbers("Decode", "D");
    if (data.format !== "raw") {
      const image = await this.decodeFile(data.bytes);
      return image && decode ? inverted(image, decode) : image;
    }
    const bits = fields.number("BitsPerComponent", "BPC") ?? BYTE_BITS;
    if (!DEPTHS.has(String(bits))) return undefined;
    const space = colorSpace(this.document, resources, fields.entry("ColorSpace", "CS")) ?? GRAY;
    const layout = { ...size, bits, components: space.components };
    if (!space.components) return undefined;
    const rgba = colored(data.bytes, layout, space, decode ?? space.decode(bits));
    const keyed = numberItems(this.document, fields.get("Mask"));
    if (keyed)
      eachPixel(data.bytes, layout, (samples, pixel) => {
        const hidden = samples.every(
          (sample, index) =>
            sample >= (keyed[index * PAIR] ?? 0) && sample <= (keyed[index * PAIR + 1] ?? 0),
        );
        if (hidden) rgba[pixel * ImageComponents.RGBA + ALPHA] = 0;
      });
    return { ...size, rgba };
  }
  private async luminance(stream: PdfStream, resources: Fields): Promise<Plane | undefined> {
    const image = await this.pixels(
      stream,
      new Fields(this.document, stream.dictionary),
      resources,
    );
    return (
      image && {
        width: image.width,
        height: image.height,
        values: image.rgba.filter((_, index) => index % ImageComponents.RGBA === 0),
      }
    );
  }
}

/** Applies a /Decode array to the finished pixels of a picture file. */
function inverted(image: RasterImage, decode: readonly number[]): RasterImage {
  const space = spaceOfCount(decode.length / PAIR);
  // Browsers turn the inverted CMYK of picture files around themselves.
  if (
    space.components !== decode.length / PAIR ||
    space === CMYK ||
    !(decode[0] === 1 && decode[1] === 0)
  )
    return image;
  const rgba = image.rgba.map((value, index) =>
    index % ImageComponents.RGBA === ALPHA ? value : COLOR_MAXIMUM - value,
  );
  return { width: image.width, height: image.height, rgba };
}
