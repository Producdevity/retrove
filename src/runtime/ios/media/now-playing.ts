import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import type { ServiceHost } from "../services/host";

const CENTER = "MPNowPlayingInfoCenter";
const ITEM = "MPContentItem";
const MANAGER = "MPPlayableContentManager";

/** The Now Playing information an app publishes; there is no lock screen here to show it. */
export function installNowPlaying(host: ServiceHost): void {
  host.hostClass(CENTER, "NSObject");
  let shared = 0,
    info = 0;
  host.method(CENTER, true, "defaultCenter", (self) => (shared ||= host.alloc(self)));
  host.method(CENTER, false, "nowPlayingInfo", () => info);
  host.method(CENTER, false, "setNowPlayingInfo:", async (_self, args) => {
    const value = args(Argument.First);
    const copy = value ? pointerResult(await host.send(value, "copy")) : 0;
    const previous = info;
    info = copy;
    if (previous) await host.release(previous);
  });
  installContentItems(host);
  installContentManager(host);
}

function installContentItems(host: ServiceHost): void {
  host.hostClass(ITEM, "NSObject");
  const progress = new Map<number, number>();
  const values = installInstanceValues(
    host,
    ITEM,
    { objects: ["title", "subtitle", "artwork"], flags: { container: 0, playable: 0 } },
    (self) => {
      progress.delete(self);
      host.destroy(self);
    },
  );
  host.method(ITEM, false, "initWithIdentifier:", async (self, args) => {
    await values.hold(self, "identifier", args(Argument.First));
    return self;
  });
  host.method(ITEM, false, "identifier", (self) => values.get(self, "identifier"));
  host.method(ITEM, false, "playbackProgress", (self) => floatBits(progress.get(self) ?? 0));
  host.method(ITEM, false, "setPlaybackProgress:", (self, args) => {
    progress.set(self, floatFromBits(args(Argument.First)));
  });
}

function installContentManager(host: ServiceHost): void {
  host.hostClass(MANAGER, "NSObject");
  let shared = 0;
  host.method(MANAGER, true, "sharedContentManager", (self) => (shared ||= host.alloc(self)));
  installInstanceValues(host, MANAGER, { words: { dataSource: 0, delegate: 0 } });
  // Only a connected head unit reads the content tree, and none can connect here.
  for (const name of ["beginUpdates", "endUpdates", "reloadData"])
    host.method(MANAGER, false, name, () => undefined);
}
