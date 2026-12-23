import { floatBits } from "../abi/scalars";
import { structureMethod } from "../uikit/host";
import { AvClass, MediaType } from "./constants";
import type { AvHost } from "./host";
import { INVALID_TIME, secondsTime, writeSize, writeTimeRange } from "./time";
import type { AvRegistry, TrackState } from "./state";
import { installTrackExtras } from "./track-extras";

const PREFERRED_VOLUME = 1;

/** AVAssetTrack: one track of a loaded asset, as its container describes it. */
export function installTracks(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.Track, AvClass.Object);
  const track = (self: number): TrackState => {
    const state = registry.tracks.get(self);
    if (!state) throw new Error("AVAssetTrack does not belong to a loaded asset.");
    return state;
  };
  const method = (selector: string, value: (state: TrackState) => number | bigint) =>
    host.method(AvClass.Track, false, selector, (self) => value(track(self)));
  method("mediaType", ({ info }) => host.constant(info.mediaType));
  method("trackID", ({ info }) => info.id);
  method("isEnabled", ({ info }) => Number(info.enabled));
  method("isPlayable", () => 1);
  method("isSelfContained", () => 1);
  method("asset", ({ asset }) => (registry.assets.has(asset) ? asset : 0));
  method("naturalTimeScale", ({ info }) => info.timescale);
  method("nominalFrameRate", ({ info }) => floatBits(info.frameRate));
  method("preferredVolume", () => floatBits(PREFERRED_VOLUME));
  host.structure(
    AvClass.Track,
    false,
    "naturalSize",
    structureMethod((self, _args, destination) => {
      const { info } = track(self);
      const video = info.mediaType === MediaType.Video;
      writeSize(host, destination, video ? info.width : 0, video ? info.height : 0);
    }),
  );
  host.structure(
    AvClass.Track,
    false,
    "timeRange",
    structureMethod((self, _args, destination) => {
      const { info } = track(self);
      writeTimeRange(
        host,
        destination,
        secondsTime(0),
        info.duration > 0 ? secondsTime(info.duration) : INVALID_TIME,
      );
    }),
  );
  installTrackExtras(host, registry);
  host.method(AvClass.Track, false, "dealloc", async (self) => {
    const state = registry.tracks.get(self);
    registry.tracks.delete(self);
    for (const object of [...(state?.segments ?? []), ...(state?.descriptions ?? [])])
      await host.release(object);
    host.destroy(self);
  });
}
