import { decodeGif } from "../../../formats/image/gif";
import { describeImage, frameProperties, type ImageFacts } from "../../../formats/image/describe";
import type { PropertyRecord } from "../../../formats/image/property-values";
import { SNIFF_BYTES, sniffImageType } from "../../../formats/image/sniff";
import { ImageType, type ImageTypeId, type Raster } from "../../../formats/image/types";

/** CGImageSourceStatus. */
export const ImageStatus = {
  Complete: 0,
  Incomplete: -1,
  ReadingHeader: -2,
  UnknownType: -3,
  InvalidData: -4,
  UnexpectedEof: -5,
} as const;
export type ImageStatusValue = (typeof ImageStatus)[keyof typeof ImageStatus];

/** The formats this runtime reads, in the order CGImageSourceCopyTypeIdentifiers lists them. */
export const SOURCE_TYPES: readonly ImageTypeId[] = [
  ImageType.Png,
  ImageType.Jpeg,
  ImageType.Gif,
  ImageType.Bmp,
];
type Decoder = (bytes: Uint8Array) => Promise<Raster | undefined>;

/** The data of a CGImageSource, whole or arriving in pieces. */
export class ImageSourceState {
  private bytes: Uint8Array = new Uint8Array();
  private final: boolean;
  private described: { readonly bytes: Uint8Array; readonly facts: ImageFacts | undefined };
  private frames: { readonly bytes: Uint8Array; readonly rasters: readonly Raster[] } | undefined;

  constructor(
    readonly hint: string | undefined,
    data?: Uint8Array,
  ) {
    this.final = data !== undefined;
    if (data) this.bytes = data;
    this.described = { bytes: this.bytes, facts: describeImage(this.bytes) };
  }
  /** CGImageSourceUpdateData: `data` holds everything received so far. */
  update(data: Uint8Array, final: boolean): void {
    this.bytes = data;
    this.final = final;
  }
  get complete(): boolean {
    return this.final;
  }
  get size(): number {
    return this.bytes.length;
  }
  private get facts(): ImageFacts | undefined {
    if (this.described.bytes !== this.bytes)
      this.described = { bytes: this.bytes, facts: describeImage(this.bytes) };
    return this.described.facts;
  }
  get type(): ImageTypeId | undefined {
    return sniffImageType(this.bytes);
  }
  get count(): number {
    return this.facts?.frameCount ?? 0;
  }
  get status(): ImageStatusValue {
    if (!this.type) {
      if (!this.final && this.bytes.length < SNIFF_BYTES) return ImageStatus.ReadingHeader;
      const hinted = SOURCE_TYPES.some((type) => type === this.hint);
      return hinted ? ImageStatus.InvalidData : ImageStatus.UnknownType;
    }
    if (!this.facts) return this.final ? ImageStatus.InvalidData : ImageStatus.ReadingHeader;
    return this.final ? ImageStatus.Complete : ImageStatus.Incomplete;
  }
  statusAtIndex(index: number): ImageStatusValue {
    const { status } = this;
    if (status !== ImageStatus.Complete && status !== ImageStatus.Incomplete) return status;
    if (index >= 0 && index < this.count) return status;
    return this.final ? ImageStatus.InvalidData : ImageStatus.Incomplete;
  }
  /** The properties of the whole file. */
  get containerProperties(): PropertyRecord | undefined {
    return this.facts?.container;
  }
  propertiesAt(index: number): PropertyRecord | undefined {
    const { facts } = this;
    return facts && index >= 0 && index < facts.frameCount
      ? frameProperties(facts, index)
      : undefined;
  }
  get orientation(): number | undefined {
    return this.facts?.orientation;
  }
  /** The pixels of one image; undefined until the whole file has arrived or when it is damaged. */
  async raster(index: number, decode: Decoder): Promise<Raster | undefined> {
    const { facts, bytes } = this;
    if (!this.final || !facts || index < 0 || index >= facts.frameCount) return undefined;
    if (facts.type !== ImageType.Gif) return index === 0 ? decode(bytes) : undefined;
    if (this.frames?.bytes !== bytes) {
      const image = decodeGif(bytes);
      this.frames = {
        bytes,
        rasters:
          image?.decoded.map((frame) => ({
            width: image.width,
            height: image.height,
            rgba: frame.rgba,
          })) ?? [],
      };
    }
    return this.frames.rasters[index];
  }
}
