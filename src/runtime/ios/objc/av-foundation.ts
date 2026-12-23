import { bundlePath } from "../media/video-source";
import type { ResumeRequests } from "../media/resume-requests";
import { browserVideo } from "../avfoundation/browser-video";
import { installAvFoundation } from "../avfoundation/install";
import { cssColor } from "../uikit/layer-colors";
import type { ServiceHost } from "../services/host";
import { guestFiles } from "../../sqlite/guest-files";
import type { AssetLocation } from "../avfoundation/asset-source";
import type { ObjcCore } from "./core";
import { constantString } from "./exported-data";
import { initialized, pointerResult } from "./runtime-types";
import { structureSender } from "./structure-send";
import { systemServices } from "./system-services";

/** AVFoundation playback, with the video drawn by the compositor through AVPlayerLayer. */
export function installAvFoundationServices(
  core: ObjcCore,
  service: ServiceHost,
  resume: ResumeRequests,
): void {
  const { registry, late, ipa, options, strings, guest, ownership } = core;
  const files = guestFiles(guest.cpu, guest.heap, systemServices(options));
  const send = (self: number, selector: string) => service.send(self, selector);
  const pathOf = async (url: number) => strings.text(pointerResult(await send(url, "path")));
  const locate = async (url: number): Promise<AssetLocation> => {
    if (!url) throw new Error("AVURLAsset needs a URL.");
    const text = async (selector: string) => strings.text(pointerResult(await send(url, selector)));
    if (pointerResult(await send(url, "isFileURL")) & 1) {
      const path = await text("path"),
        bundled = bundlePath(path);
      return ipa.has(bundled) ? { kind: "bundle", path: bundled } : { kind: "file", path };
    }
    return { kind: "remote", href: await text("absoluteString") };
  };
  const avfoundation = installAvFoundation({
    ...service,
    structure: registry.method,
    resume,
    archive: ipa,
    readFile: files.readFile,
    files: {
      exists: async (url) => files.exists(await pathOf(url)),
      write: async (url, media) =>
        files.writeFile(await pathOf(url), new Uint8Array(await media.arrayBuffer())),
      remove: async (url) => files.remove(await pathOf(url)),
    },
    createVideo: () => browserVideo(options.mediaHost),
    constant: (text) => constantString(core, text),
    locate,
    enqueue: (queue, block, args, done) => late.dispatch().enqueue(queue, block, args, done),
    retainQueue: (queue) => late.dispatch().retainQueue(queue),
    releaseQueue: (queue) => late.dispatch().releaseQueue(queue),
    background: (block, args, done) => late.dispatch().enqueueGlobal(block, args, done),
    createImage: (width, height, rgba) =>
      initialized(ownership.coreGraphics, "coreGraphics").createImage(width, height, rgba),
    color: (pointer) => {
      const rgba = ownership.coreGraphics?.colors.rgba(pointer);
      return rgba && cssColor(rgba);
    },
    sendStructure: structureSender(core),
    media: () => initialized(late.bindings.coreFoundation, "coreFoundation").media,
    note: (message, details) => options.diagnostic("info", "avfoundation", message, details),
  });
  late.bindings.layerVideos = avfoundation.videoForLayer;
  late.bindings.movieLog = avfoundation.movieLog;
}
