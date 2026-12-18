import { bundlePath } from "../media/video-source";
import type { ResumeRequests } from "../media/resume-requests";
import { browserVideo } from "../avfoundation/browser-video";
import { installAvFoundation } from "../avfoundation/install";
import type { ServiceHost } from "../services/host";
import type { AssetLocation } from "../avfoundation/asset-source";
import type { ObjcCore } from "./core";
import { constantString } from "./exported-data";
import { pointerResult } from "./runtime-types";
import { structureSender } from "./structure-send";

/** AVFoundation playback, with the video drawn by the compositor through AVPlayerLayer. */
export function installAvFoundationServices(
  core: ObjcCore,
  service: ServiceHost,
  resume: ResumeRequests,
): void {
  const { registry, late, ipa, options, strings } = core;
  const send = (self: number, selector: string) => service.send(self, selector);
  const locate = async (url: number): Promise<AssetLocation> => {
    if (!url) throw new Error("AVURLAsset needs a URL.");
    const text = async (selector: string) => strings.text(pointerResult(await send(url, selector)));
    if (pointerResult(await send(url, "isFileURL")) & 1)
      return { kind: "bundle", path: bundlePath(await text("path")) };
    return { kind: "remote", href: await text("absoluteString") };
  };
  const avfoundation = installAvFoundation({
    ...service,
    structure: registry.method,
    resume,
    archive: ipa,
    createVideo: () => browserVideo(options.mediaHost),
    constant: (text) => constantString(core, text),
    locate,
    enqueue: (queue, block, args) => late.dispatch().enqueue(queue, block, args),
    sendStructure: structureSender(core),
    note: (message, details) => options.diagnostic("info", "avfoundation", message, details),
  });
  late.bindings.layerVideos = avfoundation.videoForLayer;
}
