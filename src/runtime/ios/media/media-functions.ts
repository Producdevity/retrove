import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { Deferred } from "../objc/deferred";
import { BlockBuffers } from "./blocks/block-buffers";
import { blockBufferFunctions } from "./blocks/block-functions";
import type { Clocks } from "./clocks/clocks";
import { hostTimeFunctions } from "./clocks/host-time-functions";
import { deferredMediaFunctions } from "./deferred-functions";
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
import { BufferPools } from "./pixels/buffer-pools";
import { poolFunctions } from "./pixels/pool-functions";
import type { SampleParts } from "./samples/creation-functions";
import type { ProcessingTaps } from "./taps/processing-taps";
import { textureFunctions } from "./textures/texture-functions";
import { SampleBuffers } from "./samples/sample-buffers";
import { sampleBufferFunctions } from "./samples/sample-functions";
import { timeObjectFunctions } from "./time/dictionaries";

/** The CoreMedia and CoreVideo objects, which the functions and AVFoundation share. */
export interface MediaParts extends SampleParts {
  readonly host: MediaHost;
  readonly attachments: Attachments;
  /** CVPixelBufferPool. */
  readonly pools: BufferPools;
  /** CMClock and CMTimebase; loaded by the first use. */
  readonly clocks: Deferred<Clocks>;
  /** MTAudioProcessingTap; `peek()` finds nothing while the app has not made a tap. */
  readonly taps: Deferred<ProcessingTaps>;
}
export function mediaParts(host: MediaHost): MediaParts {
  const attachments = new Attachments(host),
    pixels = new PixelBuffers(host, attachments);
  return {
    host,
    attachments,
    blocks: new BlockBuffers(host, attachments),
    formats: new FormatDescriptions(host),
    images: { attachments, pixels },
    pools: new BufferPools(host, pixels),
    samples: new SampleBuffers(host, attachments),
    clocks: new Deferred(async () => new (await import("./clocks/clocks")).Clocks(host)),
    taps: new Deferred(
      async () => new (await import("./taps/processing-taps")).ProcessingTaps(host),
    ),
  };
}

/** The alert of MediaPlayer for the volume, which a browser does not let a page change. */
const volumeAlertFunctions: Record<string, CoreFoundationFunction> = {
  _MPVolumeSettingsAlertShow: () => undefined,
  _MPVolumeSettingsAlertHide: () => undefined,
  _MPVolumeSettingsAlertIsVisible: () => 0,
};

/** The CoreMedia and CoreVideo functions that work with CoreFoundation objects. */
export function mediaFunctions(parts: MediaParts): Record<string, CoreFoundationFunction> {
  const { host, attachments, blocks, formats, images } = parts,
    { pixels } = images,
    video = new VideoFormats(host, formats),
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
    ...poolFunctions(host, parts.pools),
    ...textureFunctions(host, images),
    ...sampleBufferFunctions(host, parts),
    ...hostTimeFunctions,
    ...volumeAlertFunctions,
    ...deferredMediaFunctions(parts),
  };
}
