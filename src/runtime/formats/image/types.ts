/** Uniform type identifiers of the image formats this runtime decodes or encodes. */
export const ImageType = {
  Png: "public.png",
  Jpeg: "public.jpeg",
  Gif: "com.compuserve.gif",
  Bmp: "com.microsoft.bmp",
} as const;
export type ImageTypeId = (typeof ImageType)[keyof typeof ImageType];

/** Straight (non-premultiplied) RGBA pixels. */
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}
/** Colour models as ImageIO names them. */
export const ColorModel = { Gray: "Gray", RGB: "RGB", CMYK: "CMYK" } as const;
export type ColorModelName = (typeof ColorModel)[keyof typeof ColorModel];
/** The values every image reports, whatever its format. */
export interface ImageHeader {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colorModel: ColorModelName;
  readonly hasAlpha: boolean;
  readonly indexed: boolean;
}
