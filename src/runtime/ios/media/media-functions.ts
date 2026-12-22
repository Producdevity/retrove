import type { CoreFoundationFunction } from "../foundation/core-foundation/types";
import { BlockBuffers } from "./blocks/block-buffers";
import { blockBufferFunctions } from "./blocks/block-functions";
import { attachmentFunctions } from "./objects/attachment-functions";
import { Attachments } from "./objects/attachments";
import type { MediaHost } from "./objects/media-host";
import { timeObjectFunctions } from "./time/dictionaries";

/** The CoreMedia and CoreVideo functions that work with CoreFoundation objects. */
export function mediaFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const attachments = new Attachments(host),
    blocks = new BlockBuffers(host, attachments);
  return {
    ...timeObjectFunctions(host),
    ...attachmentFunctions(host, attachments),
    ...blockBufferFunctions(host, blocks),
  };
}
