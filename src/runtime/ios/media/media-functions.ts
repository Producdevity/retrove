import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { BlockBuffers } from "./blocks/block-buffers";
import { blockBufferFunctions } from "./blocks/block-functions";
import { audioFormatFunctions } from "./formats/audio-format-functions";
import { FormatDescriptions } from "./formats/format-descriptions";
import { formatFunctions } from "./formats/format-functions";
import { imageFormatFunctions } from "./formats/image-format-functions";
import { VideoFormats } from "./formats/video-formats";
import { attachmentFunctions } from "./objects/attachment-functions";
import { Attachments } from "./objects/attachments";
import type { MediaHost } from "./objects/media-host";
import { pixelBufferFunctions } from "./pixels/buffer-functions";
import { creationFunctions } from "./pixels/creation-functions";
import { bufferFunctions, imageBufferFunctions } from "./pixels/image-functions";
import { PixelBuffers } from "./pixels/pixel-buffers";
import { poolFunctions } from "./pixels/pool-functions";
import { textureFunctions } from "./textures/texture-functions";
import { SampleBuffers } from "./samples/sample-buffers";
import { sampleBufferFunctions } from "./samples/sample-functions";
import { timeObjectFunctions } from "./time/dictionaries";

/** The CoreMedia and CoreVideo functions that work with CoreFoundation objects. */
export function mediaFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const attachments = new Attachments(host),
    blocks = new BlockBuffers(host, attachments),
    formats = new FormatDescriptions(host),
    video = new VideoFormats(host, formats),
    pixels = new PixelBuffers(host, attachments),
    images = { attachments, pixels },
    samples = new SampleBuffers(host, attachments),
    shared = attachmentFunctions(host, attachments);
  return {
    ...timeObjectFunctions(host),
    ...shared,
    ...blockBufferFunctions(host, blocks),
    ...formatFunctions(host, formats, video),
    ...audioFormatFunctions(host, formats),
    ...imageFormatFunctions(host, formats, images),
    ...bufferFunctions(host, attachments, shared),
    ...imageBufferFunctions(host, attachments, pixels),
    ...creationFunctions(host, pixels),
    ...pixelBufferFunctions(host, pixels),
    ...poolFunctions(host, pixels),
    ...textureFunctions(host, images),
    ...sampleBufferFunctions(host, { samples, blocks, formats, images }),
  };
}
