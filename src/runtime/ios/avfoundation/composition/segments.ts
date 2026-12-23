import { compare } from "../../media/time/arithmetic";
import { Argument } from "../../objc/host";
import { structureMethod } from "../../uikit/host";
import { createAsset, trackObjects } from "../asset";
import { AvClass, AvError } from "../constants";
import type { ReadingContext } from "../reading/context";
import { SPAN_WORDS, spanArgument } from "../reading/guest-values";
import { Instances, releaseAll } from "../reading/instances";
import { TIME_RANGE_BYTES, writeTimeRange } from "../time";
import { endOf, isEmpty, ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import type { SegmentSource, SourceParts } from "./composition-state";

const SEGMENT = "AVCompositionTrackSegment";

interface Segment {
  /** The retained NSURL of the media, or zero for an empty segment. */
  readonly url: number;
  readonly trackID: number;
  readonly from: Span;
  readonly to: Span;
  /** The retained asset that the URL names, once a track needs it. */
  asset: number;
}

/** The AVCompositionTrackSegment objects, which describe the parts of a track. */
export class Segments {
  readonly states = new Instances<Segment>(SEGMENT);
  constructor(private readonly context: ReadingContext) {}

  /** Autoreleased objects for the parts of a track. */
  objects(parts: SourceParts): number[] {
    const { host, registry } = this.context;
    return parts.map(({ media, from, to }) => {
      const url = media ? registry.asset(media.asset).url : 0;
      const segment = this.states.add(host.alloc(host.classNamed(SEGMENT)), {
        url: url && host.retain(url),
        trackID: (media && registry.tracks.get(media.track)?.info.id) ?? 0,
        from,
        to,
        asset: media ? host.retain(media.asset) : 0,
      });
      return host.autorelease(segment);
    });
  }
  /** The track that a segment names, whose asset the segment retains. */
  async source(self: number): Promise<SegmentSource | undefined> {
    const { host, registry } = this.context,
      state = this.states.get(self);
    if (!state.url && !state.asset) return undefined;
    state.asset ||= createAsset(
      host,
      registry,
      host.alloc(host.classNamed(AvClass.UrlAsset)),
      state.url,
    );
    const tracks = await trackObjects(host, registry, state.asset),
      track = tracks.find((entry) => registry.tracks.get(entry)?.info.id === state.trackID);
    return track ? { asset: state.asset, track } : undefined;
  }
  /** The error of segments that cannot follow one another in a track, or undefined. */
  problem(segments: readonly number[]): number | undefined {
    let end = ticks(0, 1);
    for (const segment of segments) {
      const { from, to, url, asset } = this.states.get(segment);
      if (isEmpty(to)) return AvError.InvalidSegmentDuration;
      if (compare(to.start, end)) return AvError.SegmentsNotContiguous;
      if (url || asset) {
        if (compare(from.start, ticks(0, 1)) < 0) return AvError.InvalidSegmentSourceStart;
        if (isEmpty(from)) return AvError.InvalidSegmentSourceDuration;
      }
      end = endOf(to);
    }
    return undefined;
  }
}

/** AVCompositionTrackSegment. */
export function installSegments({ host }: ReadingContext, { states }: Segments): void {
  const empty = (self: number, span: Span) =>
    states.add(self, { url: 0, trackID: 0, from: span, to: span, asset: 0 });
  const filled = (self: number, args: (index: number) => number) => {
    const url = args(Argument.First),
      from = spanArgument(args, Argument.Third);
    return states.add(self, {
      url: url && host.retain(url),
      trackID: args(Argument.Second),
      from,
      to: spanArgument(args, Argument.Third + SPAN_WORDS),
      asset: 0,
    });
  };
  const made = () => host.alloc(host.classNamed(SEGMENT));
  host.method(SEGMENT, false, "initWithTimeRange:", (self, args) =>
    empty(self, spanArgument(args, 0)),
  );
  host.method(SEGMENT, true, "compositionTrackSegmentWithTimeRange:", (_, args) =>
    host.autorelease(empty(made(), spanArgument(args, 0))),
  );
  host.method(SEGMENT, false, "initWithURL:trackID:sourceTimeRange:targetTimeRange:", filled);
  host.method(
    SEGMENT,
    true,
    "compositionTrackSegmentWithURL:trackID:sourceTimeRange:targetTimeRange:",
    (_, args) => host.autorelease(filled(made(), args)),
  );
  host.method(SEGMENT, false, "isEmpty", (self) => {
    const { url, asset } = states.get(self);
    return Number(!url && !asset);
  });
  host.method(SEGMENT, false, "sourceURL", (self) => states.get(self).url);
  host.method(SEGMENT, false, "sourceTrackID", (self) => states.get(self).trackID);
  host.structure(
    SEGMENT,
    false,
    "timeMapping",
    structureMethod((self, _args, destination) => {
      const { from, to } = states.get(self);
      writeTimeRange(host, destination, from.start, from.duration);
      writeTimeRange(host, destination + TIME_RANGE_BYTES, to.start, to.duration);
    }),
  );
  host.method(SEGMENT, false, "dealloc", async (self) => {
    const state = states.take(self);
    if (state) await releaseAll(host, [state.url, state.asset]);
    host.destroy(self);
  });
}
