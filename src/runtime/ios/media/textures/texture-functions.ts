import { imagePixelBytes } from "../../../graphics/gles/image-textures";
import { RenderingAPI } from "../../../graphics/fixed-function/host";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import { CoreVideoSymbols } from "../core-video-symbols";
import type { Images } from "../formats/image-format-functions";
import { apertureOf } from "../formats/image-geometry";
import { numberIn, textEntries, writeFloats } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { VideoStatus } from "../pixels/pixel-buffers";
import { TextureCaches } from "./texture-caches";
import type { TextureLayout } from "./texture-caches";

const CreateWord = {
  Cache: 1,
  Image: 2,
  Target: 4,
  Width: 6,
  Height: 7,
  Format: 8,
  Type: 9,
  Plane: 10,
  Result: 11,
} as const;
const CornerWord = { LowerLeft: 1, LowerRight: 2, UpperRight: 3, UpperLeft: 4 } as const;
const TEXTURE_2D = 0x0de1;
const DEFAULT_AGE_SECONDS = 1;
const HALF = 2;

/** Fits the caller's texture on a plane of the image, or tells what is wrong with it. */
function layoutOf({ pixels }: Images, a: Arguments): TextureLayout | number {
  const buffer = pixels.get(a(CreateWord.Image));
  if (!buffer) return VideoStatus.InvalidArgument;
  if (a(CreateWord.Target) !== TEXTURE_2D) return VideoStatus.Unsupported;
  const index = buffer.planar ? a(CreateWord.Plane) : 0,
    [plane, blocks] = [buffer.planes[index], buffer.format.planes[index]],
    [width, height] = [a(CreateWord.Width), a(CreateWord.Height)],
    [format, type] = [a(CreateWord.Format), a(CreateWord.Type)];
  if (!plane || !blocks || !width || !height) return VideoStatus.InvalidArgument;
  if (width > plane.width || height > plane.height) return VideoStatus.InvalidSize;
  if (blocks.blockWidth !== 1 || blocks.blockBytes !== imagePixelBytes(format, type))
    return VideoStatus.NotOpenGlCompatible;
  return { ...plane, width, height, format, type };
}

/** The CVOpenGLESTextureCache and CVOpenGLESTexture functions. */
export function textureFunctions(
  host: MediaHost,
  images: Images,
): Record<string, CoreFoundationFunction> {
  const caches = new TextureCaches(host, images);
  const texCoords: CoreFoundationFunction = (a) => {
    const image = caches.get(a(0))?.image ?? 0,
      buffer = images.pixels.get(image);
    if (!buffer) return;
    const { width, height, horizontal, vertical } = apertureOf(
        host,
        images.attachments.named(image, CoreVideoSymbols._kCVImageBufferCleanApertureKey),
        buffer,
      ),
      [centreX, centreY] = [buffer.width / HALF + horizontal, buffer.height / HALF + vertical],
      [left, right] = [centreX - width / HALF, centreX + width / HALF].map((x) => x / buffer.width),
      [top, bottom] = [centreY - height / HALF, centreY + height / HALF].map(
        (y) => y / buffer.height,
      );
    const corner = (word: number, s = 0, t = 0) => {
      if (a(word)) writeFloats(host, a(word), [s, t]);
    };
    corner(CornerWord.LowerLeft, left, bottom);
    corner(CornerWord.LowerRight, right, bottom);
    corner(CornerWord.UpperRight, right, top);
    corner(CornerWord.UpperLeft, left, top);
  };
  return {
    _CVOpenGLESTextureCacheCreate: async (a) => {
      const [context, result] = [a(Argument.Third), a(Argument.Fifth)];
      if (!result) return VideoStatus.InvalidArgument;
      host.write(result, 0);
      if (allocatorDenied(host, a(0))) return VideoStatus.AllocationFailed;
      if (!context || (await host.send(context, "API")) === RenderingAPI.OpenGLES1)
        return VideoStatus.InvalidArgument;
      const age = textEntries(host, a(Argument.Second)).get(
        CoreVideoSymbols._kCVOpenGLESTextureCacheMaximumTextureAgeKey,
      );
      host.write(
        result,
        caches.create(context, Number(numberIn(host, age) ?? DEFAULT_AGE_SECONDS)),
      );
      return VideoStatus.Ok;
    },
    _CVOpenGLESTextureCacheCreateTextureFromImage: async (a) => {
      const result = a(CreateWord.Result);
      if (!result) return VideoStatus.InvalidArgument;
      host.write(result, 0);
      if (allocatorDenied(host, a(0))) return VideoStatus.AllocationFailed;
      const layout = layoutOf(images, a);
      if (typeof layout === "number") return layout;
      const shown = await caches.show(a(CreateWord.Cache), a(CreateWord.Image), layout);
      if (typeof shown === "number") return shown;
      host.write(result, shown.texture);
      return VideoStatus.Ok;
    },
    _CVOpenGLESTextureCacheFlush: (a) => caches.flush(a(0)),
    _CVOpenGLESTextureGetName: (a) => caches.get(a(0))?.name ?? 0,
    _CVOpenGLESTextureGetTarget: (a) => (caches.get(a(0)) ? TEXTURE_2D : 0),
    _CVOpenGLESTextureIsFlipped: (a) => Number(caches.get(a(0)) !== undefined),
    _CVOpenGLESTextureGetCleanTexCoords: texCoords,
  };
}
