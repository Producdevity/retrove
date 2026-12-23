import type { AvHost } from "../host";
import type { AvRegistry } from "../state";
import type { TrackTimeline } from "../timeline/library";
import { readingContext } from "./context";
import type { SampleMaker } from "./make-samples";

/** A format description, which the caller owns, for each different format in a track. */
function describe(maker: SampleMaker, track: TrackTimeline): number[] {
  if (track.kind === "video") {
    const tracks = new Set(track.parts.flatMap(({ media }) => (media ? [media.track] : [])));
    return [...tracks].map((found) => maker.videoDescription(found));
  }
  const media = new Set(track.parts.flatMap((part) => (part.media ? [part.media] : [])));
  return [...media].map(({ packets, format }) =>
    maker.soundDescription(packets?.format ?? format, packets?.cookie),
  );
}

/** The CMFormatDescription objects of an AVAssetTrack; none for media that is not read here. */
export async function formatDescriptions(
  host: AvHost,
  registry: AvRegistry,
  self: number,
): Promise<number> {
  const context = readingContext(host, registry),
    state = registry.tracks.get(self),
    timeline = state && !state.descriptions && (await context.timeline(self));
  if (state && timeline) state.descriptions ??= describe(context.maker, timeline);
  return host.array(state?.descriptions ?? []);
}
