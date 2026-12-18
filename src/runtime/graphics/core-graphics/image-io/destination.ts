import type { PropertyRecord } from "../../../formats/image/property-values";
import type { ImageTypeId, Raster } from "../../../formats/image/types";
import { encodeImage } from "./encode";

export type DestinationTarget =
  | { readonly kind: "data"; readonly pointer: number }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "consumer"; readonly pointer: number };
interface AddedImage {
  readonly raster: Raster;
  readonly properties: PropertyRecord;
  readonly background: readonly [number, number, number] | undefined;
}
/** The images and properties waiting for CGImageDestinationFinalize. */
export class DestinationState {
  properties: PropertyRecord = {};
  private readonly images: AddedImage[] = [];
  private done = false;
  constructor(
    readonly type: ImageTypeId,
    readonly target: DestinationTarget,
    readonly count: number,
  ) {}
  get finalized(): boolean {
    return this.done;
  }
  get accepting(): boolean {
    return !this.done && this.images.length < this.count;
  }
  add(image: AddedImage): void {
    if (this.accepting) this.images.push(image);
  }
  /** The file bytes, or undefined unless exactly one image was added as the destination promised. */
  finish(): Uint8Array | undefined {
    if (this.done) return undefined;
    this.done = true;
    const [image] = this.images;
    if (!image || this.images.length !== this.count || this.count !== 1) return undefined;
    return encodeImage({
      type: this.type,
      raster: image.raster,
      properties: { ...this.properties, ...image.properties },
      background: image.background,
    });
  }
}
