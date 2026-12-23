import { AvError } from "./constants";
import { MediaFailure } from "./element";
import { preparedVideos } from "../media/prepared-videos";
import type { VideoNode } from "./element";

/**
 * A hidden video element in the media host; the compositor shows it once a layer places it. Only one
 * that is heard takes an element the last tap prepared, as there are few of them.
 */
export function browserVideo(host: HTMLElement | undefined, heard: boolean): VideoNode {
  if (!host) throw new MediaFailure(AvError.Unknown, "Video output unavailable");
  const { ownerDocument } = host;
  const element = heard
    ? preparedVideos(ownerDocument).take()
    : ownerDocument.createElement("video");
  element.playsInline = true;
  element.preload = "auto";
  element.controls = false;
  element.style.display = "none";
  host.append(element);
  return {
    surface: element,
    node: element,
    document: ownerDocument,
    dispose() {
      element.pause();
      element.removeAttribute("src");
      element.load();
      element.remove();
    },
  };
}
