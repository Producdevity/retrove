import { AvError } from "./constants";
import { MediaFailure } from "./element";
import { preparedVideos } from "../media/prepared-videos";
import type { VideoNode } from "./element";

/** A hidden video element in the media host; the compositor shows it once a layer places it. */
export function browserVideo(host: HTMLElement | undefined): VideoNode {
  if (!host) throw new MediaFailure(AvError.Unknown, "Video output unavailable");
  const { ownerDocument } = host;
  const element = preparedVideos(ownerDocument).take();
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
