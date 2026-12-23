import { affineArguments } from "../../../graphics/core-graphics/affine";
import { decodeImageFile } from "../../../graphics/core-graphics/encoded-images";
import { Argument, type GuestArguments } from "../../objc/host";
import { float, floatsMethod } from "../../spritekit/host";
import { rectOf, touched, type Area } from "../image/area";
import { bitmapFormat, bitmapPicture } from "../image/formats";
import type { Picture } from "../image/raster";
import { transformed } from "../image/sampling";
import { cropPicture, NOTHING, pixelPicture, solid } from "../image/sources";
import { CiClass, constructors, type CoreImage } from "./host";

/** Arguments of `imageWithBitmapData:bytesPerRow:size:format:colorSpace:`; the size takes two. */
const BitmapArgument = { Data: 0, RowBytes: 1, Width: 2, Height: 3, Format: 4 } as const;
const RectField = { X: 0, Y: 1, Width: 2, Height: 3 } as const;

/** The pixels of a CGRect argument. */
export const areaArgument = (args: GuestArguments, first = 0): Area =>
  touched([
    float(args, first + RectField.X),
    float(args, first + RectField.Y),
    float(args, first + RectField.Width),
    float(args, first + RectField.Height),
  ]);

/** The makers of images by what follows `imageWith` and `initWith`. */
function installSources(ci: CoreImage): void {
  const { host, images } = ci,
    { data } = host.core;
  type Source = (args: GuestArguments) => Picture | undefined | Promise<Picture | undefined>;
  const define = (suffix: string, source: Source, withOptions = false) => {
    for (const ending of withOptions ? [suffix, `${suffix}options:`] : [suffix])
      constructors(
        ci,
        CiClass.Image,
        images,
        { make: `imageWith${ending}`, initialize: `initWith${ending}` },
        source,
      );
  };
  const contents = (pointer: number) =>
    pointer && host.isKind(pointer, "NSData") ? data.contents(pointer).slice() : undefined;
  const decoded = async (pointer: number) => {
    const bytes = contents(pointer),
      pixels = bytes && (await decodeImageFile(bytes));
    return pixels && pixelPicture(pixels);
  };
  define(
    "CGImage:",
    (args) => {
      const pixels = ci.graphics().pixels(args(Argument.First));
      return pixels ? pixelPicture(pixels) : undefined;
    },
    true,
  );
  define("Data:", (args) => decoded(args(Argument.First)), true);
  define(
    "ContentsOfURL:",
    async (args) => {
      const url = args(Argument.First);
      if (!url) return undefined;
      const file = await host.object(host.classNamed("NSData"), "dataWithContentsOfURL:", [url]);
      return decoded(file);
    },
    true,
  );
  define("Color:", (args) => {
    const color = ci.colors.get(args(Argument.First));
    return color && solid(color);
  });
  define("BitmapData:bytesPerRow:size:format:colorSpace:", (args) => {
    const bytes = contents(args(BitmapArgument.Data)),
      format = bitmapFormat(args(BitmapArgument.Format));
    if (!bytes || !format) return undefined;
    return bitmapPicture(bytes, {
      width: Math.floor(float(args, BitmapArgument.Width)),
      height: Math.floor(float(args, BitmapArgument.Height)),
      rowBytes: args(BitmapArgument.RowBytes),
      format,
    });
  });
  host.method(CiClass.Image, true, "emptyImage", (cls) => ci.image(NOTHING, cls));
}

export function installImages(ci: CoreImage): void {
  const { host, images } = ci,
    name = CiClass.Image;
  host.hostClass(name, "NSObject");
  installSources(ci);
  const pictureOf = (self: number) => images.get(self) ?? NOTHING;
  floatsMethod(host, name, false, "extent", (self) => rectOf(pictureOf(self).extent));
  host.method(name, false, "imageByApplyingTransform:", (self, args) =>
    ci.image(transformed(pictureOf(self), affineArguments(args))),
  );
  host.method(name, false, "imageByCroppingToRect:", (self, args) =>
    ci.image(cropPicture(pictureOf(self), areaArgument(args))),
  );
  // Nothing in an image is ever judged to need a correction.
  for (const selector of ["autoAdjustmentFilters", "autoAdjustmentFiltersWithOptions:"])
    host.method(name, false, selector, () => host.array([]));
  // Metadata of the file an image came from is not kept.
  host.method(name, false, "properties", () =>
    host.object(host.classNamed("NSDictionary"), "dictionary"),
  );
  for (const selector of ["copy", "copyWithZone:"])
    host.method(name, false, selector, (self) => host.retain(self));
}
