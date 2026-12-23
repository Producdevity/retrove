import type { RasterImage } from "../../core-graphics/bitmap-context";
import { readFont, type FontLook, type PdfFont } from "../fonts/font";
import type { PdfDocument } from "../file/document";
import type { Fields } from "../file/objects";
import { type PdfDictionary, type PdfStream } from "../file/objects";
import { operations, type Operation } from "./content";
import { ImageReader, type DecodeImage } from "./images";

/** Pixels of decoded pictures kept for the next time a page is drawn. */
const KEPT_PIXELS = 0x100_0000;
/** The canvas font for text whose font is not in the file. */
export type SystemFont = (look: FontLook, size: number) => string;

/** What drawing keeps about one document between pages: its fonts, pictures and parsed content. */
export class Scene {
  private readonly fonts = new WeakMap<PdfDictionary, PdfFont>();
  private readonly contents = new WeakMap<object, readonly Operation[]>();
  private readonly pictures = new Map<PdfStream, RasterImage | undefined>();
  private readonly reader: ImageReader;
  private pixels = 0;
  constructor(
    readonly document: PdfDocument,
    decode: DecodeImage,
    readonly systemFont: SystemFont,
  ) {
    this.reader = new ImageReader(document, decode);
  }
  font(fields: Fields): PdfFont {
    let font = this.fonts.get(fields.dictionary);
    if (!font) this.fonts.set(fields.dictionary, (font = readFont(this.document, fields)));
    return font;
  }
  /** The operations of a content, which `owner` stands for. */
  operations(owner: object, read: () => Uint8Array | undefined): readonly Operation[] {
    let list = this.contents.get(owner);
    if (!list) this.contents.set(owner, (list = [...operations(read() ?? new Uint8Array(0))]));
    return list;
  }
  streamOperations(stream: PdfStream): readonly Operation[] {
    return this.operations(stream, () => {
      const data = this.document.data(stream);
      return data?.format === "raw" ? data.bytes : undefined;
    });
  }
  image(stream: PdfStream): RasterImage | undefined {
    return this.pictures.get(stream);
  }
  async loadImage(stream: PdfStream, resources: Fields): Promise<void> {
    if (this.pictures.has(stream)) return;
    const image = await this.reader.read(stream, resources);
    this.pictures.set(stream, image);
    if (image) this.pixels += image.width * image.height;
  }
  /** Forgets the pictures when they take too much memory. */
  trim(): void {
    if (this.pixels <= KEPT_PIXELS) return;
    this.pictures.clear();
    this.pixels = 0;
  }
}
