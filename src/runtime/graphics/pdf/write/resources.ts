import { crc32 } from "../../../formats/crc32";
import type { RasterImage } from "../../core-graphics/bitmap-context";
import type { PdfObject, PdfReference } from "../file/objects";
import type { PdfFile } from "./file";
import { boolean, dictionary, integer, name, numberText, real } from "./objects";

const CHANNELS = 4;
const COLORS = 3;
const SAMPLE_BITS = 8;
const OPAQUE = 255;

/** The fonts, images and states of a new file, which all its pages share. */
export class SharedResources {
  /** The /Resources dictionary of every page. */
  readonly dictionary: PdfReference;
  private readonly states = new Map<string, PdfObject>();
  private readonly objects = new Map<string, PdfReference>();
  private readonly images = new Map<string, string>();
  private readonly fonts = new Map<string, PdfReference>();
  constructor(readonly file: PdfFile) {
    this.dictionary = file.reserve();
  }
  /** The operator that sets the opacity and blend mode. */
  state(alpha: number, blend: string): string {
    const key = `G${numberText(alpha).replace(".", "_")}${blend}`;
    if (!this.states.has(key))
      this.states.set(key, dictionary({ ca: real(alpha), CA: real(alpha), BM: name(blend) }));
    return `/${key} gs`;
  }
  font(reference: PdfReference): string {
    const key = `F${this.fonts.size + 1}`;
    this.fonts.set(key, reference);
    return key;
  }
  /** Names an image or form for the Do operator. */
  drawable(reference: PdfReference): string {
    const key = `X${this.objects.size + 1}`;
    this.objects.set(key, reference);
    return key;
  }
  /** The name of an image; the same pixels are stored once. */
  image({ width, height, rgba }: RasterImage, smooth: boolean): string {
    const key = [
      width,
      height,
      smooth,
      crc32(0, new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length)),
    ].join();
    let known = this.images.get(key);
    if (known === undefined) {
      known = this.drawable(this.storeImage(width, height, rgba, smooth));
      this.images.set(key, known);
    }
    return known;
  }
  private storeImage(
    width: number,
    height: number,
    rgba: Uint8ClampedArray,
    smooth: boolean,
  ): PdfReference {
    const count = width * height,
      colors = new Uint8Array(count * COLORS),
      alphas = new Uint8Array(count);
    for (let pixel = 0; pixel < count; pixel++) {
      const from = pixel * CHANNELS;
      colors.set(rgba.subarray(from, from + COLORS), pixel * COLORS);
      alphas[pixel] = rgba[from + COLORS] ?? OPAQUE;
    }
    const entries = {
      Type: name("XObject"),
      Subtype: name("Image"),
      Width: integer(width),
      Height: integer(height),
      BitsPerComponent: integer(SAMPLE_BITS),
      Interpolate: boolean(smooth),
    };
    const mask = alphas.every((alpha) => alpha === OPAQUE)
      ? {}
      : { SMask: this.file.addStream(alphas, { ...entries, ColorSpace: name("DeviceGray") }) };
    return this.file.addStream(colors, { ...entries, ...mask, ColorSpace: name("DeviceRGB") });
  }
  finish(): void {
    this.file.set(
      this.dictionary,
      dictionary({
        ExtGState: dictionary(Object.fromEntries(this.states)),
        Font: dictionary(Object.fromEntries(this.fonts)),
        XObject: dictionary(Object.fromEntries(this.objects)),
      }),
    );
  }
}
