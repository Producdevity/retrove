import { CoreVideoSymbols } from "../core-video-symbols";
import type { MediaHost } from "../objects/media-host";
import { numberIn, textEntries } from "../objects/media-host";
import type { Alignment, Edges } from "./pixel-layout";

/** Rows of new buffers start at a multiple of 16 bytes and planes at a multiple of 64. */
const DEFAULT_ALIGNMENT: Alignment = { row: 16, plane: 64 };

/** What a pixel buffer attributes dictionary asks for; undefined for a key it lacks. */
export interface BufferAttributes {
  readonly width: number | undefined;
  readonly height: number | undefined;
  /** The first format when the dictionary offers several. */
  readonly format: number | undefined;
  readonly edges: Edges;
  readonly alignment: Alignment;
  /** The CFAllocator for the pixels, zero for the default. */
  readonly allocator: number;
}

const isPowerOfTwo = (value: number): boolean => value > 0 && (value & (value - 1)) === 0;

/** Reads a pixel buffer attributes dictionary; undefined when a value makes no sense. */
export function readAttributes(host: MediaHost, dictionary: number): BufferAttributes | undefined {
  const entries = textEntries(host, dictionary);
  const count = (key: string): number | undefined => {
    const value = numberIn(host, entries.get(key));
    return value === undefined ? undefined : Number(value);
  };
  const [format] = formatsIn(host, entries.get(CoreVideoSymbols._kCVPixelBufferPixelFormatTypeKey));
  const edges = {
    left: count(CoreVideoSymbols._kCVPixelBufferExtendedPixelsLeftKey) ?? 0,
    right: count(CoreVideoSymbols._kCVPixelBufferExtendedPixelsRightKey) ?? 0,
    top: count(CoreVideoSymbols._kCVPixelBufferExtendedPixelsTopKey) ?? 0,
    bottom: count(CoreVideoSymbols._kCVPixelBufferExtendedPixelsBottomKey) ?? 0,
  };
  const alignment = {
    row: count(CoreVideoSymbols._kCVPixelBufferBytesPerRowAlignmentKey) || DEFAULT_ALIGNMENT.row,
    plane: count(CoreVideoSymbols._kCVPixelBufferPlaneAlignmentKey) || DEFAULT_ALIGNMENT.plane,
  };
  if (Object.values(edges).some((edge) => edge < 0)) return undefined;
  if (!Object.values(alignment).every(isPowerOfTwo)) return undefined;
  return {
    width: count(CoreVideoSymbols._kCVPixelBufferWidthKey),
    height: count(CoreVideoSymbols._kCVPixelBufferHeightKey),
    format,
    edges,
    alignment,
    allocator: entries.get(CoreVideoSymbols._kCVPixelBufferMemoryAllocatorKey) ?? 0,
  };
}
/** The pixel formats in an attribute that holds one number or an array of them. */
export function formatsIn(host: MediaHost, pointer = 0): number[] {
  if (!pointer) return [];
  const items = host.isKind(pointer, "NSArray") ? host.items(pointer) : [pointer];
  return items.flatMap((item) => {
    const value = numberIn(host, item);
    return value === undefined ? [] : [Number(value) >>> 0];
  });
}
