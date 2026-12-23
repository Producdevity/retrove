import { deferClasses } from "../objc/deferred";
import { installAssets } from "./asset";
import { installAssetExtras } from "./asset-extras";
import { installCapture } from "./capture";
import { avHost } from "./host";
import type { AvPlatform } from "./host";
import { installItems } from "./item";
import { installLayers } from "./layer";
import { installPlayers } from "./player";
import { installQueuePlayers } from "./queue-player";
import { ReadingClasses } from "./reading/classes";
import { installRecorder } from "./recorder";
import { AvRegistry } from "./state";

export interface AvFoundation {
  /** The video element that shows `layer`, when it is an AVPlayerLayer with an item. */
  readonly videoForLayer: (layer: number) => HTMLElement | undefined;
  /** The access or error log of the MediaPlayer movie in an element, or zero. */
  readonly movieLog: (kind: "access" | "error", video: HTMLVideoElement) => Promise<number>;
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
  return {
    videoForLayer,
    movieLog: async (kind, video) => {
      const { movieLog } = await import("./logs/item-log"),
        { readingContext } = await import("./reading/context");
      return movieLog(readingContext(host, registry), kind, video);
    },
  };
}
