import { installAssets } from "./asset";
import { installAssetExtras } from "./asset-extras";
import { installCapture } from "./capture";
import { avHost } from "./host";
import type { AvPlatform } from "./host";
import { installItems } from "./item";
import { installLayers } from "./layer";
import { installPlayers } from "./player";
import { installQueuePlayers } from "./queue-player";
import { installRecorder } from "./recorder";
import { AvRegistry } from "./state";

export interface AvFoundation {
  /** The video element that shows `layer`, when it is an AVPlayerLayer with an item. */
  readonly videoForLayer: (layer: number) => HTMLElement | undefined;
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
  return { videoForLayer };
}
