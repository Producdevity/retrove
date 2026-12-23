import { floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { trackObjects } from "./asset";
import { AvClass, ItemStatus, MediaType } from "./constants";
import type { AvHost } from "./host";
import { AUDIO_MIX, render } from "./item-extras";
import type { AvRegistry, ItemState, ItemTrackState } from "./state";

/** Turns the picture or the only sound of an item on or off; false where that takes a mix. */
function switched(registry: AvRegistry, item: ItemState, changed: number): boolean {
  const states = item.tracks.flatMap((track) => registry.itemTracks.get(track) ?? []),
    typeOf = ({ assetTrack }: ItemTrackState) => registry.tracks.get(assetTrack)?.info.mediaType,
    type = typeOf(states[item.tracks.indexOf(changed)] ?? { assetTrack: 0, enabled: false }),
    alike = states.filter((state) => typeOf(state) === type),
    off = alike.every(({ enabled }) => !enabled);
  if (type === MediaType.Video) item.media.pictureOff = off;
  else if (type === MediaType.Audio) item.media.sound.setSilent(off);
  // Text is not shown while an item plays.
  else return true;
  return alike.length === 1 && !(type === MediaType.Audio && item.props.has(AUDIO_MIX));
}

/** AVPlayerItemTrack and AVPlayerItem.tracks, which list the asset's tracks once an item is ready. */
export function installItemTracks(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.ItemTrack, AvClass.Object);
  const track = (self: number): ItemTrackState => {
    const state = registry.itemTracks.get(self);
    if (!state) throw new Error("AVPlayerItemTrack does not belong to an item.");
    return state;
  };
  host.method(AvClass.Item, false, "tracks", async (self) => {
    const state = registry.item(self);
    if (state.status !== ItemStatus.ReadyToPlay) return host.array([]);
    const assetTracks = await trackObjects(host, registry, state.asset);
    if (state.tracks.length === 0)
      for (const assetTrack of assetTracks) {
        const pointer = host.alloc(host.classNamed(AvClass.ItemTrack));
        registry.itemTracks.set(pointer, { assetTrack: host.retain(assetTrack), enabled: true });
        state.tracks.push(pointer);
      }
    return host.array(state.tracks);
  });
  host.method(AvClass.ItemTrack, false, "assetTrack", (self) => track(self).assetTrack);
  host.method(AvClass.ItemTrack, false, "isEnabled", (self) => Number(track(self).enabled));
  host.method(AvClass.ItemTrack, false, "setEnabled:", async (self, args) => {
    const state = track(self),
      enabled = !!args(Argument.First);
    if (state.enabled === enabled) return;
    state.enabled = enabled;
    for (const item of registry.items.values())
      if (item.tracks.includes(self) && !switched(registry, item, self))
        await render(host, registry, item);
  });
  host.method(AvClass.ItemTrack, false, "currentVideoFrameRate", (self) => {
    const info = registry.tracks.get(track(self).assetTrack)?.info;
    return floatBits(info?.frameRate ?? 0);
  });
  host.method(AvClass.ItemTrack, false, "dealloc", async (self) => {
    const state = registry.itemTracks.get(self);
    registry.itemTracks.delete(self);
    if (state) await host.release(state.assetTrack);
    host.destroy(self);
  });
}
