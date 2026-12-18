import type { ImageIoHost } from "./host";
import { SourceKey } from "./keys";
import { asFlag } from "./values";

export interface ThumbnailOptions {
  readonly maxPixelSize: number | undefined;
  /** Whether a thumbnail may be made from the full image; embedded thumbnails are not read. */
  readonly fromImage: boolean;
  readonly transform: boolean;
}
function optionValues(host: ImageIoHost, options: number): Map<string, unknown> {
  return new Map(host.entries(options).map(([key, value]) => [key, host.value(value)]));
}
export function sourceHint(host: ImageIoHost, options: number): string | undefined {
  const hint = optionValues(host, options).get(SourceKey.TypeHint);
  return typeof hint === "string" ? hint : undefined;
}
export function thumbnailOptions(host: ImageIoHost, options: number): ThumbnailOptions {
  const values = optionValues(host, options);
  const size = values.get(SourceKey.MaxPixelSize);
  return {
    maxPixelSize: typeof size === "number" && size >= 1 ? Math.floor(size) : undefined,
    fromImage:
      asFlag(values.get(SourceKey.ThumbnailAlways)) ||
      asFlag(values.get(SourceKey.ThumbnailIfAbsent)),
    transform: asFlag(values.get(SourceKey.ThumbnailTransform)),
  };
}
