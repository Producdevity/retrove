import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreVideoSymbols } from "../core-video-symbols";
import { apertureOf, apertureRect, pixelAspect } from "../formats/image-geometry";
import type { Attachments } from "../objects/attachments";
import { AttachmentMode } from "../objects/attachments";
import { numberIn, textEntries, writeFloats } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import type { PixelBuffers } from "./pixel-buffers";

/** The one CMAttachment function without a CVBuffer counterpart of the same shape. */
const COPY_ATTACHMENTS = "_CMCopyDictionaryOfAttachments";
const NO_SIZE = { width: 0, height: 0 };

/** The attachments and references that every CVBuffer has; retain and release accept null. */
export function bufferFunctions(
  host: MediaHost,
  attachments: Attachments,
  shared: Record<string, CoreFoundationFunction>,
): Record<string, CoreFoundationFunction> {
  const retain: CoreFoundationFunction = (a) => (a(0) ? host.retain(a(0)) : 0);
  const release: CoreFoundationFunction = async (a) => {
    if (a(0)) await host.release(a(0));
  };
  const functions: Record<string, CoreFoundationFunction> = {
    _CVBufferGetAttachments: async (a) => {
      const mode = a(1);
      if (mode !== AttachmentMode.ShouldPropagate && mode !== AttachmentMode.ShouldNotPropagate)
        return 0;
      const held = await attachments.dictionary(a(0), mode);
      return held ? host.autorelease(held) : host.foundation.property({});
    },
  };
  for (const name of ["Buffer", "PixelBuffer", "PixelBufferPool"]) {
    functions[`_CV${name}Retain`] = retain;
    functions[`_CV${name}Release`] = release;
  }
  for (const [name, call] of Object.entries(shared))
    if (name !== COPY_ATTACHMENTS) functions[name.replace("_CM", "_CVBuffer")] = call;
  return functions;
}

/** The sizes and the color space of a CVImageBuffer after its attachments. */
export function imageBufferFunctions(
  host: MediaHost,
  attachments: Attachments,
  buffers: PixelBuffers,
): Record<string, CoreFoundationFunction> {
  const aperture = (image: number) =>
    apertureOf(
      host,
      attachments.named(image, CoreVideoSymbols._kCVImageBufferCleanApertureKey),
      buffers.get(image) ?? NO_SIZE,
    );
  const displaySize = (image: number): number[] => {
    const display = textEntries(
        host,
        attachments.named(image, CoreVideoSymbols._kCVImageBufferDisplayDimensionsKey),
      ),
      width = numberIn(host, display.get(CoreVideoSymbols._kCVImageBufferDisplayWidthKey)),
      height = numberIn(host, display.get(CoreVideoSymbols._kCVImageBufferDisplayHeightKey));
    if (width !== undefined && height !== undefined) return [Number(width), Number(height)];
    const clean = aperture(image),
      aspect = pixelAspect(
        host,
        attachments.named(image, CoreVideoSymbols._kCVImageBufferPixelAspectRatioKey),
      );
    return [clean.width * aspect, clean.height];
  };
  return {
    _CVImageBufferGetEncodedSize: (a) => {
      const { width, height } = buffers.get(a(1)) ?? NO_SIZE;
      writeFloats(host, a(0), [width, height]);
      return a(0);
    },
    _CVImageBufferGetDisplaySize: (a) => {
      writeFloats(host, a(0), displaySize(a(1)));
      return a(0);
    },
    _CVImageBufferGetCleanRect: (a) => {
      const size = buffers.get(a(1)) ?? NO_SIZE;
      writeFloats(host, a(0), apertureRect(aperture(a(1)), size, false));
      return a(0);
    },
    _CVImageBufferGetColorSpace: (a) =>
      attachments.named(a(0), CoreVideoSymbols._kCVImageBufferCGColorSpaceKey),
    _CVImageBufferIsFlipped: (a) => Number(buffers.get(a(0)) !== undefined),
  };
}
