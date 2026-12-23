import { floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { timeFromSeconds } from "../media/core-media-time";
import { structureMethod } from "../uikit/host";
import { replyLater } from "../services/host";
import { hasCharacteristic, valueStatus } from "./characteristics";
import { AvClass, MediaType, TRACK_KEYS } from "./constants";
import type { AvHost } from "./host";
import { optional } from "./optional";
import {
  INVALID_TIME,
  readTime,
  secondsTime,
  timeSeconds,
  writeTime,
  writeTimeRange,
  writeTransform,
  TIME_RANGE_BYTES,
} from "./time";
import type { AvRegistry, TrackState } from "./state";

const BITS_PER_BYTE = 8;
/** Fine enough that common frame rates, such as 29.97, keep their exact frame duration. */
const FRAME_TIMESCALE = 30000;
const EMPTY_LISTS = [
  "commonMetadata",
  "availableMetadataFormats",
  "availableTrackAssociationTypes",
] as const;

function installSegments(host: AvHost, registry: AvRegistry, track: (self: number) => TrackState) {
  host.hostClass(AvClass.Segment, AvClass.Object);
  const segment = (self: number) => {
    const state = registry.segments.get(self);
    if (!state) throw new Error("AVAssetTrackSegment does not belong to a track.");
    return state;
  };
  host.method(AvClass.Segment, false, "isEmpty", () => 0);
  host.structure(
    AvClass.Segment,
    false,
    "timeMapping",
    structureMethod((self, _args, destination) => {
      const { start, duration } = segment(self);
      for (const offset of [0, 1])
        writeTimeRange(
          host,
          destination + offset * TIME_RANGE_BYTES,
          secondsTime(start),
          secondsTime(duration),
        );
    }),
  );
  host.method(AvClass.Segment, false, "dealloc", (self) => {
    registry.segments.delete(self);
    host.destroy(self);
  });
  const segments = (state: TrackState): number[] => {
    if (state.segments.length === 0 && state.info.duration > 0) {
      const pointer = host.alloc(host.classNamed(AvClass.Segment));
      registry.segments.set(pointer, { start: 0, duration: state.info.duration });
      state.segments.push(pointer);
    }
    return state.segments;
  };
  host.method(AvClass.Track, false, "segments", (self) => host.array(segments(track(self))));
  host.method(AvClass.Track, false, "segmentForTrackTime:", (self, args) => {
    const state = track(self);
    const seconds = timeSeconds(readTime(args, Argument.First));
    const inside = seconds >= 0 && seconds < state.info.duration;
    return inside ? (segments(state)[0] ?? 0) : 0;
  });
}

/** The AVAssetTrack properties that need no more than the container's track header. */
export function installTrackExtras(host: AvHost, registry: AvRegistry): void {
  const track = (self: number): TrackState => {
    const state = registry.tracks.get(self);
    if (!state) throw new Error("AVAssetTrack does not belong to a loaded asset.");
    return state;
  };
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Track, false, selector, implementation);
  for (const name of EMPTY_LISTS) method(name, () => host.array([]));
  method("formatDescriptions", (self) =>
    optional(
      host,
      () => import("./reading/track-formats"),
      ({ formatDescriptions }) => formatDescriptions(host, registry, self),
      () => host.array([]),
    ),
  );
  method("associatedTracksOfType:", () => host.array([]));
  method("metadataForFormat:", () => host.array([]));
  method("estimatedDataRate", (self) => {
    const { info } = track(self);
    return floatBits(info.duration > 0 ? (info.dataBytes * BITS_PER_BYTE) / info.duration : 0);
  });
  method("totalSampleDataLength", (self) => BigInt(track(self).info.dataBytes));
  method("languageCode", (self) => host.constant(track(self).info.language));
  method("extendedLanguageTag", () => 0);
  method("hasMediaCharacteristic:", (self, args) =>
    Number(hasCharacteristic(track(self).info.mediaType, host.text(args(Argument.First)))),
  );
  host.structure(
    AvClass.Track,
    false,
    "preferredTransform",
    structureMethod((self, _args, destination) =>
      writeTransform(host, destination, track(self).info.transform),
    ),
  );
  host.structure(
    AvClass.Track,
    false,
    "minFrameDuration",
    structureMethod((self, _args, destination) => {
      const { frameRate } = track(self).info;
      writeTime(
        host,
        destination,
        frameRate > 0 ? timeFromSeconds(1 / frameRate, FRAME_TIMESCALE) : INVALID_TIME,
      );
    }),
  );
  host.structure(
    AvClass.Track,
    false,
    "samplePresentationTimeForTrackTime:",
    structureMethod((self, args, destination) => {
      const { info } = track(self);
      const seconds = timeSeconds(readTime(args, Argument.First));
      const inside = seconds >= 0 && seconds <= info.duration;
      const frame = info.mediaType === MediaType.Video && info.frameRate > 0;
      const snapped = frame ? Math.floor(seconds * info.frameRate) / info.frameRate : seconds;
      writeTime(host, destination, inside ? secondsTime(snapped) : INVALID_TIME);
    }),
  );
  method("loadValuesAsynchronouslyForKeys:completionHandler:", (self, args) => {
    track(self);
    return replyLater(host, args(Argument.Second), () => []);
  });
  method("statusOfValueForKey:error:", (self, args) => {
    track(self);
    return valueStatus(host, TRACK_KEYS, args(Argument.First), args(Argument.Second));
  });
  installSegments(host, registry, track);
}
