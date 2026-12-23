import { CMYK_COMPONENTS, cmykToRgba } from "./cmyk";
import type { Imports } from "./context-calls";
import { colorKeyedPixels, maskSamples, maskedPixels } from "./image-masks";
import { ImageComponents, rgbaImageMetadata } from "./image-metadata";
import { createQuartzImage, quartzPixels } from "./quartz-images";
import type { ImageObject, QuartzObjects } from "./quartz-objects";

const MaskArgument = {
  Width: 0,
  Height: 1,
  BitsPerComponent: 2,
  BitsPerPixel: 3,
  Stride: 4,
  Provider: 5,
  Decode: 6,
  Interpolate: 7,
} as const;
const ProfileArgument = { Data: 2 } as const;
const DataArgument = { Info: 0, Data: 1, Size: 2, Release: 3 } as const;
const BYTE_BITS = 8;
const BIT_DEPTHS: readonly number[] = [1, BYTE_BITS];
const BITS_PER_BYTE = BYTE_BITS;
const DECODE_FLOATS = 2;
const MASKING_STRIDE = 2;
const NAME_GRAY = /gray/i;
const NAME_RGB = /rgb/i;
const NAME_CMYK = /cmyk/i;
const NAME_NO_RGB = /lab|xyz/i;
const SINGLE = 1;

interface ExtraHost {
  /** The contents of a provider of any kind, including file providers. */
  bytes(pointer: number): Uint8Array | undefined;
  allocate(size: number): number;
  free(pointer: number): void;
}

/** Retained copy of an image that points at the same pixels with another color space. */
function reinterpreted(objects: QuartzObjects, image: ImageObject, space: number): number {
  const pointer = objects.add({
    kind: "image",
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    stride: image.stride,
    bitsPerComponent: image.bitsPerComponent,
    alpha: image.alpha,
    bitmapInfo: image.bitmapInfo,
    space,
    interpolate: image.interpolate,
    ...(image.source ? { source: image.source } : {}),
    ...(image.rgba && !image.source ? { rgba: image.rgba } : {}),
  });
  if (!pointer) return 0;
  if (image.source) objects.retain(image.source.provider);
  objects.retain(space);
  return pointer;
}

function imageImports(objects: QuartzObjects, host: ExtraHost): Imports {
  const readDecode = (pointer: number) =>
    pointer ? objects.floats(pointer, DECODE_FLOATS) : undefined;
  return {
    _CGImageCreateCopy: (a) => (objects.image(a(0)) ? objects.retain(a(0)) : 0),
    _CGImageCreateCopyWithColorSpace: (a) => {
      const image = objects.image(a(0)),
        space = objects.space(a(1));
      if (!image || !space || objects.space(image.space)?.components !== space.components) return 0;
      return reinterpreted(objects, image, a(1));
    },
    _CGImageGetDataProvider: (a) => {
      const image = objects.image(a(0));
      if (!image) return 0;
      if (image.source) return image.source.provider;
      if (image.dataProvider) return image.dataProvider;
      const pixels = quartzPixels(objects, a(0))?.rgba;
      if (!pixels) return 0;
      const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      image.dataProvider = objects.add({ kind: "provider", data: 0, bytes });
      return image.dataProvider;
    },
    _CGImageGetDecode: () => 0,
    _CGImageGetRenderingIntent: () => 0,
    _CGImageIsMask: (a) => Number(objects.image(a(0))?.isMask ?? false),
    _CGImageMaskCreate: (a) => {
      const width = a(MaskArgument.Width),
        height = a(MaskArgument.Height),
        bits = a(MaskArgument.BitsPerComponent);
      const input = host.bytes(a(MaskArgument.Provider));
      const stride = a(MaskArgument.Stride);
      if (!input || !width || !height || !BIT_DEPTHS.includes(bits)) return 0;
      if (
        a(MaskArgument.BitsPerPixel) !== bits ||
        stride * (height - 1) + Math.ceil((width * bits) / BITS_PER_BYTE) > input.length
      )
        return 0;
      const space = objects.add({ kind: "space", components: ImageComponents.Gray });
      if (!space) return 0;
      const inverted = readDecode(a(MaskArgument.Decode))?.[0] === SINGLE;
      return objects.add({
        kind: "image",
        ...rgbaImageMetadata(width, height, space),
        interpolate: Boolean(a(MaskArgument.Interpolate)),
        rgba: maskSamples(input, width, height, bits, stride, inverted),
        isMask: true,
      });
    },
    _CGImageCreateWithMask: (a) => {
      const image = quartzPixels(objects, a(0)),
        mask = quartzPixels(objects, a(1));
      if (!image || !mask) return 0;
      return createQuartzImage(objects, image.width, image.height, maskedPixels(image, mask));
    },
    _CGImageCreateWithMaskingColors: (a) => {
      const image = quartzPixels(objects, a(0)),
        { components, toRgba } = objects.space(image?.space ?? 0) ?? {};
      // The colors of the other spaces are gone once the image is decoded.
      if (!image || !components || toRgba || !a(1) || image.isMask) return 0;
      return createQuartzImage(
        objects,
        image.width,
        image.height,
        colorKeyedPixels(image, objects.floats(a(1), components * MASKING_STRIDE), components),
      );
    },
  };
}

function providerImports(objects: QuartzObjects, host: ExtraHost): Imports {
  return {
    _CGDataProviderCreateWithData: (a) =>
      a(DataArgument.Data)
        ? objects.add({
            kind: "provider",
            data: 0,
            memory: {
              address: a(DataArgument.Data),
              size: a(DataArgument.Size),
              info: a(DataArgument.Info),
              release: a(DataArgument.Release),
            },
          })
        : 0,
    _CGDataProviderRetain: (a) => (a(0) ? objects.retain(a(0)) : 0),
    _CGDataProviderCopyData: (a) => {
      const bytes = host.bytes(a(0));
      if (!bytes) return 0;
      const staging = host.allocate(Math.max(bytes.length, SINGLE));
      if (!staging) return 0;
      try {
        objects.cpu.write(staging, bytes);
        return objects.objc.funcs._CFDataCreate((index) => [0, staging, bytes.length][index] ?? 0);
      } finally {
        host.free(staging);
      }
    },
  };
}

function colorSpaceExtraImports(objects: QuartzObjects, host: ExtraHost): Imports {
  const create = (components: number, profile?: Uint8Array) =>
    objects.add({ kind: "space", components, ...(profile ? { profile } : {}) });
  const createCmyk = (profile?: Uint8Array) =>
    objects.add({
      kind: "space",
      components: CMYK_COMPONENTS,
      model: "cmyk",
      toRgba: cmykToRgba,
      ...(profile ? { profile } : {}),
    });
  return {
    _CGColorSpaceCreateWithName: (a) => {
      const name = a(0) ? objects.objc.stringText(a(0)) : "";
      if (NAME_CMYK.test(name)) return createCmyk();
      if (NAME_NO_RGB.test(name)) return 0;
      if (NAME_GRAY.test(name)) return create(ImageComponents.Gray);
      return NAME_RGB.test(name) ? create(ImageComponents.RGB) : 0;
    },
    _CGColorSpaceCreateCalibratedGray: () => create(ImageComponents.Gray),
    _CGColorSpaceCreateCalibratedRGB: () => create(ImageComponents.RGB),
    _CGColorSpaceCreateICCBased: (a) => {
      const profile = host.bytes(a(ProfileArgument.Data));
      if (a(0) === CMYK_COMPONENTS) return createCmyk(profile);
      return a(0) === ImageComponents.Gray || a(0) === ImageComponents.RGB
        ? create(a(0), profile)
        : 0;
    },
    _CGColorSpaceCreatePattern: (a) => {
      const base = a(0);
      const baseSpace = base ? objects.space(base) : undefined;
      if (base && !baseSpace) return 0;
      const pointer = objects.add({
        kind: "space",
        components: baseSpace?.components ?? 0,
        model: "pattern",
        ...(base ? { base } : {}),
      });
      if (pointer && base) objects.retain(base);
      return pointer;
    },
    _CGColorSpaceCreateDeviceCMYK: () => createCmyk(),
    _CGColorSpaceGetBaseColorSpace: (a) => objects.space(a(0))?.base ?? 0,
    _CGColorSpaceGetColorTableCount: (a) => {
      const { table, base = 0 } = objects.space(a(0)) ?? {};
      return table ? table.length / (objects.space(base)?.components ?? 1) : 0;
    },
  };
}

/** Image copies and masks, data providers over guest memory, and the named color spaces. */
export function imageExtraImports(objects: QuartzObjects, host: ExtraHost): Imports {
  return {
    ...imageImports(objects, host),
    ...providerImports(objects, host),
    ...colorSpaceExtraImports(objects, host),
  };
}
