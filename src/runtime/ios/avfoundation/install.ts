import { deferClasses } from "../objc/deferred";
import { installAssets } from "./asset";
import { installAssetExtras } from "./asset-extras";
import { CaptureClasses } from "./capture/classes";
import { installCapture } from "./capture/session";
import { avHost } from "./host";
import type { AvPlatform } from "./host";
import { installItems } from "./item";
import { installLayers } from "./layer";
import type { MovieMedia } from "../media/movie-state";
import { movieMedia } from "./movie-media";
import { installPlayers } from "./player";
import { installQueuePlayers } from "./queue-player";
import { ReadingClasses } from "./reading/classes";
import { installRecorder } from "./recorder";
import { SpeechClasses } from "./speech/classes";
import { AvRegistry } from "./state";

export interface AvFoundation {
  /** The video element that shows `layer`, when it is an AVPlayerLayer with an item. */
  readonly videoForLayer: (layer: number) => HTMLElement | undefined;
  readonly movies: MovieMedia;
}

/** AVAsset, AVPlayerItem, AVPlayer, AVPlayerLayer, and capture and recording as unavailable. */
export function installAvFoundation(platform: AvPlatform): AvFoundation {
  const host = avHost(platform);
  const registry = new AvRegistry();
  installAssets(host, registry);
  installAssetExtras(host, registry);
  installItems(host, registry);
  installPlayers(host, registry);
  installQueuePlayers(host, registry);
  const videoForLayer = installLayers(host, registry);
  installCapture(host);
  installRecorder(host);
  deferClasses(host, ReadingClasses, async () => {
    const { installReading } = await import("./reading/install");
    return installReading(host, registry);
  });
  deferClasses(host, CaptureClasses, async () => {
    const { installCaptureOutputs } = await import("./capture/outputs");
    return installCaptureOutputs(host);
  });
  deferClasses(host, SpeechClasses, async () => {
    const { installSpeech } = await import("./speech/install");
    return installSpeech(host);
  });
  return {
    videoForLayer,
    movies: movieMedia(host, registry),
  };
}
