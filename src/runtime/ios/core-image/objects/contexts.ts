import { drawRasterImage } from "../../../graphics/core-graphics/bitmap-context";
import { Argument, type GuestArguments } from "../../objc/host";
import { float, floatsMethod } from "../../spritekit/host";
import { heightOf, isBounded, isEmpty, widthOf, type Area } from "../image/area";
import { bitmapFormat, pixelBytes, writeRow } from "../image/formats";
import type { Picture, Raster } from "../image/raster";
import { straightBytes } from "../image/sources";
import { areaArgument } from "./images";
import { CiClass, type CoreImage } from "./host";

/** The longest side of an image, as graphics chips with OpenGL ES 3 have it. */
const MAXIMUM_SIZE = 4096;
const RECT_WORDS = 4;
const POINT_WORDS = 2;
/** Arguments of `render:toBitmap:rowBytes:bounds:format:colorSpace:`; the bounds take four. */
const RenderArgument = { Image: 0, Bitmap: 1, RowBytes: 2, Bounds: 3, Format: 7 } as const;
const NO_GL_DRAWING =
  "CIContext cannot draw into an OpenGL ES framebuffer yet; createCGImage:fromRect: works";

/** The pixels of a rectangle, or undefined when it has none or too many. */
export function drawnPixels(picture: Picture | undefined, area: Area): Raster | undefined {
  if (!picture || isEmpty(area) || !isBounded(area)) return undefined;
  return widthOf(area) * heightOf(area) > MAXIMUM_SIZE * MAXIMUM_SIZE
    ? undefined
    : picture.render(area);
}
/** An owned CGImage of a rectangle, or 0. */
export function createCGImage(ci: CoreImage, picture: Picture | undefined, area: Area): number {
  const raster = drawnPixels(picture, area);
  return raster ? ci.graphics().createImage(raster.width, raster.height, straightBytes(raster)) : 0;
}

function installDrawing(ci: CoreImage, gl: ReadonlySet<number>): void {
  const { host } = ci,
    name = CiClass.Context;
  type Rect = readonly [x: number, y: number, width: number, height: number];
  const draw = (self: number, image: number, area: Area, [x, y, width, height]: Rect) => {
    if (gl.has(self)) {
      host.core.options.diagnostic("warn", "graphics", NO_GL_DRAWING);
      return;
    }
    const raster = drawnPixels(ci.images.get(image), area);
    if (!raster) return;
    const pixels = { width: raster.width, height: raster.height, rgba: straightBytes(raster) };
    ci.graphics().drawCurrent((canvas) => drawRasterImage(canvas, pixels, x, y, width, height));
  };
  const numbers = (args: GuestArguments, count: number) =>
    Array.from({ length: count }, (_, index) => float(args, Argument.Second + index));
  host.method(name, false, "drawImage:inRect:fromRect:", (self, args) => {
    const [x = 0, y = 0, width = 0, height = 0] = numbers(args, RECT_WORDS),
      area = areaArgument(args, Argument.Second + RECT_WORDS);
    draw(self, args(Argument.First), area, [x, y, width, height]);
  });
  host.method(name, false, "drawImage:atPoint:fromRect:", (self, args) => {
    const [x = 0, y = 0] = numbers(args, POINT_WORDS),
      area = areaArgument(args, Argument.Second + POINT_WORDS);
    draw(self, args(Argument.First), area, [x, y, widthOf(area), heightOf(area)]);
  });
}

/** CIContext, which computes the pixels of images; its options change nothing about them. */
export function installContexts(ci: CoreImage): void {
  const { host } = ci,
    name = CiClass.Context,
    gl = new Set<number>();
  host.hostClass(name, "NSObject");
  host.core.ownership.onDestroy((self) => void gl.delete(self));
  const make = (cls: number) => host.autorelease(host.alloc(cls));
  for (const selector of ["context", "contextWithOptions:"])
    host.method(name, true, selector, make);
  host.method(name, false, "initWithOptions:", (self) => self);
  for (const selector of ["contextWithEAGLContext:", "contextWithEAGLContext:options:"])
    host.method(name, true, selector, (cls, args) => {
      const eagl = args(Argument.First);
      if (!eagl) return 0;
      const self = make(cls);
      gl.add(self);
      ci.link(self, eagl);
      return self;
    });
  // Core Graphics images here always have 8 bits for each of red, green, blue and alpha.
  for (const selector of ["createCGImage:fromRect:", "createCGImage:fromRect:format:colorSpace:"])
    host.method(name, false, selector, (_self, args) =>
      createCGImage(ci, ci.images.get(args(Argument.First)), areaArgument(args, Argument.Second)),
    );
  for (const selector of ["inputImageMaximumSize", "outputImageMaximumSize"])
    floatsMethod(host, name, false, selector, () => [MAXIMUM_SIZE, MAXIMUM_SIZE]);
  host.method(name, false, "render:toBitmap:rowBytes:bounds:format:colorSpace:", (_self, args) => {
    const raster = drawnPixels(
        ci.images.get(args(RenderArgument.Image)),
        areaArgument(args, RenderArgument.Bounds),
      ),
      format = bitmapFormat(args(RenderArgument.Format)),
      bitmap = args(RenderArgument.Bitmap);
    if (!raster || !format || !bitmap) return;
    const row = new Uint8Array(raster.width * pixelBytes(format));
    for (let line = 0; line < raster.height; line++) {
      writeRow(raster, line, format, row);
      host.core.memory.writeBytes(bitmap + line * args(RenderArgument.RowBytes), row);
    }
  });
  installDrawing(ci, gl);
}
