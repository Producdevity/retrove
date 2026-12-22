import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import type { FormatDescriptions } from "./format-descriptions";
import { FormatStatus, MediaType } from "./format-descriptions";
import type { VideoFormats } from "./video-formats";

/** Hands a created description to the caller, or the reason there is none. */
export function deliver(
  host: MediaHost,
  allocator: number,
  result: number,
  create: () => number,
): number {
  if (!result) return FormatStatus.InvalidParameter;
  if (allocatorDenied(host, allocator)) return FormatStatus.AllocationFailed;
  const pointer = create();
  if (!pointer) return FormatStatus.InvalidParameter;
  host.write(result, pointer);
  return FormatStatus.Ok;
}

/** The keys in an argument that is one string or an array of them. */
function keyTexts(host: MediaHost, pointer: number): string[] {
  if (!pointer) return [];
  if (host.isKind(pointer, "NSString")) return [host.text(pointer)];
  return host.items(pointer).map(host.text);
}

function commonFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  return {
    _CMFormatDescriptionCreate: (a) =>
      deliver(host, a(0), a(Argument.Fifth), () =>
        formats.create(a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
      ),
    _CMMuxedFormatDescriptionCreate: (a) =>
      deliver(host, a(0), a(Argument.Fourth), () =>
        formats.create(MediaType.Muxed, a(Argument.Second), a(Argument.Third)),
      ),
    _CMFormatDescriptionEqual: async (a) => Number(await formats.equal(a(0), a(Argument.Second))),
    _CMFormatDescriptionEqualIgnoringExtensionKeys: async (a) =>
      Number(
        await formats.equal(a(0), a(Argument.Second), {
          keys: keyTexts(host, a(Argument.Third)),
          atoms: keyTexts(host, a(Argument.Fourth)),
        }),
      ),
    _CMFormatDescriptionGetMediaType: (a) => formats.get(a(0))?.mediaType ?? 0,
    _CMFormatDescriptionGetMediaSubType: (a) => formats.get(a(0))?.subType ?? 0,
    _CMFormatDescriptionGetExtensions: (a) => formats.get(a(0))?.extensions ?? 0,
    _CMFormatDescriptionGetExtension: (a) =>
      a(Argument.Second) ? formats.extension(a(0), host.text(a(Argument.Second))) : 0,
  };
}

function videoFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
  video: VideoFormats,
): Record<string, CoreFoundationFunction> {
  return {
    _CMVideoFormatDescriptionCreate: (a) =>
      deliver(host, a(0), a(Argument.Sixth), () =>
        formats.create(MediaType.Video, a(Argument.Second), a(Argument.Fifth), {
          width: a(Argument.Third) | 0,
          height: a(Argument.Fourth) | 0,
        }),
      ),
    _CMVideoFormatDescriptionGetDimensions: (a) => {
      const { width, height } = formats.get(a(1)) ?? { width: 0, height: 0 };
      host.write(a(0), width);
      host.write(a(0) + WORD_BYTES, height);
      return a(0);
    },
    _CMVideoFormatDescriptionGetPresentationDimensions: (a) => {
      video.writePresentation(a(0), a(1), !!a(Argument.Third), !!a(Argument.Fourth));
      return a(0);
    },
    _CMVideoFormatDescriptionGetCleanAperture: (a) => {
      video.writeAperture(a(0), a(1), !!a(Argument.Third));
      return a(0);
    },
    _CMVideoFormatDescriptionGetExtensionKeysCommonWithImageBuffers: () => video.commonKeys(),
  };
}

export const formatFunctions = (
  host: MediaHost,
  formats: FormatDescriptions,
  video: VideoFormats,
): Record<string, CoreFoundationFunction> => ({
  ...commonFunctions(host, formats),
  ...videoFunctions(host, formats, video),
});
