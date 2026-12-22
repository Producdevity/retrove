import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { Argument } from "../../foundation/core-foundation/types";
import { CoreMediaSymbols } from "../core-media-symbols";
import type { Attachments } from "../objects/attachments";
import { newDictionary, numberIn } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { overallBytesPerRow } from "../pixels/buffer-functions";
import type { PixelBuffers } from "../pixels/pixel-buffers";
import { FormatStatus, MediaType } from "./format-descriptions";
import type { FormatDescriptions } from "./format-descriptions";
import { deliver } from "./format-functions";
import { COMMON_KEYS } from "./video-formats";

const BYTES_PER_ROW = CoreMediaSymbols._kCMFormatDescriptionExtension_BytesPerRow;

export interface Images {
  readonly attachments: Attachments;
  readonly pixels: PixelBuffers;
}

/** Whether a description names the format, size and shared attachments of an image buffer. */
export async function matchesImage(
  formats: FormatDescriptions,
  { attachments, pixels }: Images,
  format: number,
  image: number,
): Promise<boolean> {
  const [description, buffer] = [formats.get(format), pixels.get(image)];
  if (!description || !buffer || description.mediaType !== MediaType.Video) return false;
  if (description.subType !== buffer.format.code) return false;
  if (description.width !== buffer.width || description.height !== buffer.height) return false;
  for (const key of COMMON_KEYS)
    if (!(await formats.sameValue(formats.extension(format, key), attachments.named(image, key))))
      return false;
  return true;
}

/** The CMVideoFormatDescription functions that take an image buffer. */
export function imageFormatFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
  images: Images,
): Record<string, CoreFoundationFunction> {
  const { attachments, pixels } = images;
  return {
    _CMVideoFormatDescriptionCreateForImageBuffer: async (a) => {
      const image = a(Argument.Second),
        buffer = pixels.get(image);
      if (!buffer) return FormatStatus.InvalidParameter;
      const extensions = await newDictionary(host);
      const set = async (key: string, value: number) => {
        if (!value) return;
        const name = host.autorelease(host.makeString(key));
        await host.send(extensions, "setObject:forKey:", [value, name]);
      };
      for (const key of COMMON_KEYS) await set(key, attachments.named(image, key));
      await set(BYTES_PER_ROW, host.foundation.number(overallBytesPerRow(buffer)));
      const status = deliver(host, a(0), a(Argument.Third), () =>
        formats.create(MediaType.Video, buffer.format.code, extensions, {
          width: buffer.width,
          height: buffer.height,
        }),
      );
      await host.release(extensions);
      return status;
    },
    _CMVideoFormatDescriptionMatchesImageBuffer: async (a) => {
      const buffer = pixels.get(a(Argument.Second)),
        stride = numberIn(host, formats.extension(a(0), BYTES_PER_ROW));
      if (!buffer || stride !== overallBytesPerRow(buffer)) return 0;
      return Number(await matchesImage(formats, images, a(0), a(Argument.Second)));
    },
  };
}
