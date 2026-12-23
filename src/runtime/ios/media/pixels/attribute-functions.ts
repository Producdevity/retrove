import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreVideoSymbols as Symbols } from "../core-video-symbols";
import { newDictionary, numberIn, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { formatsIn, readAttributes } from "./buffer-attributes";
import { VideoStatus } from "./pixel-buffers";
import type { PixelBuffer, PixelBuffers } from "./pixel-buffers";

const FORMATS = Symbols._kCVPixelBufferPixelFormatTypeKey;
const SURFACE = Symbols._kCVPixelBufferIOSurfacePropertiesKey;
const SIZES: readonly string[] = [
  Symbols._kCVPixelBufferWidthKey,
  Symbols._kCVPixelBufferHeightKey,
];
/** Attributes for which the greatest value satisfies everyone; alignments are powers of two. */
const GREATEST: readonly string[] = [
  Symbols._kCVPixelBufferExtendedPixelsLeftKey,
  Symbols._kCVPixelBufferExtendedPixelsRightKey,
  Symbols._kCVPixelBufferExtendedPixelsTopKey,
  Symbols._kCVPixelBufferExtendedPixelsBottomKey,
  Symbols._kCVPixelBufferBytesPerRowAlignmentKey,
  Symbols._kCVPixelBufferPlaneAlignmentKey,
  Symbols._kCVPixelBufferCGBitmapContextCompatibilityKey,
  Symbols._kCVPixelBufferCGImageCompatibilityKey,
  Symbols._kCVPixelBufferOpenGLCompatibilityKey,
  Symbols._kCVPixelBufferOpenGLESCompatibilityKey,
];

/** A dictionary the caller owns, from values by the text of their keys. */
async function dictionaryOf(host: MediaHost, values: ReadonlyMap<string, number>): Promise<number> {
  const result = await newDictionary(host);
  for (const [key, value] of values)
    await host.send(result, "setObject:forKey:", [value, host.autorelease(host.makeString(key))]);
  return result;
}

/** The one value that satisfies two attributes, undefined when none does. */
async function combined(
  host: MediaHost,
  key: string,
  left: number,
  right: number,
): Promise<number | undefined> {
  const [first, second] = [numberIn(host, left), numberIn(host, right)];
  if (key === FORMATS) {
    const allowed = formatsIn(host, right),
      common = formatsIn(host, left).filter((format) => allowed.includes(format));
    if (!common.length) return undefined;
    return host.foundation.property(common.length > 1 ? common : common[0]);
  }
  if (SIZES.includes(key)) return first === second ? left : undefined;
  if (GREATEST.includes(key)) return Number(second ?? 0) > Number(first ?? 0) ? right : left;
  if (key !== SURFACE) return left;
  return host.autorelease(
    await dictionaryOf(host, new Map([...textEntries(host, right), ...textEntries(host, left)])),
  );
}

/** Whether a buffer is what one made with these attributes could have been. */
function fits(host: MediaHost, buffer: PixelBuffer, dictionary: number): boolean {
  const wanted = readAttributes(host, dictionary),
    formats = textEntries(host, dictionary).get(FORMATS);
  if (!wanted) return false;
  const { edges, alignment, width, height } = wanted,
    entries = textEntries(host, dictionary),
    aligned = (key: string, all: readonly number[], to: number) =>
      !entries.has(key) || all.every((value) => value % to === 0);
  return (
    (width === undefined || width === buffer.width) &&
    (height === undefined || height === buffer.height) &&
    (!formats || formatsIn(host, formats).includes(buffer.format.code)) &&
    edges.left <= buffer.edges.left &&
    edges.right <= buffer.edges.right &&
    edges.top <= buffer.edges.top &&
    edges.bottom <= buffer.edges.bottom &&
    aligned(
      Symbols._kCVPixelBufferBytesPerRowAlignmentKey,
      buffer.planes.map(({ bytesPerRow }) => bytesPerRow),
      alignment.row,
    )
  );
}

/** The functions that compare and join pixel buffer attributes. */
export const attributeFunctions = (
  host: MediaHost,
  buffers: PixelBuffers,
): Record<string, CoreFoundationFunction> => ({
  _CVPixelBufferCreateResolvedAttributesDictionary: async (a) => {
    const [allocator, list, result] = [a(0), a(1), a(Argument.Third)];
    if (!result || (list && !host.isKind(list, "NSArray"))) return VideoStatus.InvalidArgument;
    if (allocatorDenied(host, allocator)) return VideoStatus.AllocationFailed;
    const resolved = new Map<string, number>();
    for (const attributes of list ? host.items(list) : [])
      for (const [key, value] of textEntries(host, attributes)) {
        const known = resolved.get(key),
          both = known === undefined ? value : await combined(host, key, known, value);
        if (both === undefined) {
          host.write(result, 0);
          return VideoStatus.InvalidAttributes;
        }
        resolved.set(key, both);
      }
    host.write(result, await dictionaryOf(host, resolved));
    return VideoStatus.Ok;
  },
  _CVPixelBufferIsCompatibleWithAttributes: (a) => {
    const buffer = buffers.get(a(0));
    return Number(!!buffer && (!a(1) || fits(host, buffer, a(1))));
  },
});
