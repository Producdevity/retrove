import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { BlockBuffers } from "./blocks/block-buffers";
import { blockBufferFunctions } from "./blocks/block-functions";
import { audioFormatFunctions } from "./formats/audio-format-functions";
import { FormatDescriptions } from "./formats/format-descriptions";
import { formatFunctions } from "./formats/format-functions";
import { VideoFormats } from "./formats/video-formats";
import { attachmentFunctions } from "./objects/attachment-functions";
import { Attachments } from "./objects/attachments";
import type { MediaHost } from "./objects/media-host";
import { timeObjectFunctions } from "./time/dictionaries";

/** The CoreMedia and CoreVideo functions that work with CoreFoundation objects. */
export function mediaFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const attachments = new Attachments(host),
    blocks = new BlockBuffers(host, attachments),
    formats = new FormatDescriptions(host),
    video = new VideoFormats(host, formats);
  return {
    ...timeObjectFunctions(host),
    ...attachmentFunctions(host, attachments),
    ...blockBufferFunctions(host, blocks),
    ...formatFunctions(host, formats, video),
    ...audioFormatFunctions(host, formats),
  };
}
