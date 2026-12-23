import { floatBits } from "../../abi/scalars";
import { add, compare, isValid } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { AvError, AV_ERROR_DOMAIN } from "../constants";
import type { ReadingContext } from "../reading/context";
import {
  floatArgument,
  SPAN_WORDS,
  spanArgument,
  timeArgument,
  transformArgument,
} from "../reading/guest-values";
import { structureMethod } from "../../uikit/host";
import { TIME_WORDS, writeTimeRange } from "../time";
import { insertEmpty, insertParts, removeSpan, scaleSpan } from "../timeline/editing";
import { durationOf, endOf, intersection, place, ticks } from "../timeline/timeline";
import type { Part, Span } from "../timeline/timeline";
import type { Compositions, SegmentSource } from "./composition-state";
import type { Segments } from "./segments";

const TRACK = "AVCompositionTrack";
const MUTABLE = "AVMutableCompositionTrack";
const ZERO = ticks(0, 1);

/**
 * Puts a span of an asset's track into a composition track; an invalid time means its end. Returns
 * the AVError code when the media cannot be read.
 */
export async function insertSource(
  context: ReadingContext,
  compositions: Compositions,
  target: number,
  insertion: { readonly track: number; readonly span: Span; readonly at: Time },
): Promise<number | undefined> {
  const { registry } = context,
    { track, span } = insertion,
    asset = registry.tracks.get(track)?.asset ?? 0,
    media = await context.timeline(track),
    length = media && durationOf<unknown>(media.parts);
  if (!length || !registry.assets.has(asset)) return AvError.OperationNotSupportedForAsset;
  const from = intersection(span, { start: ZERO, duration: length });
  if (!from) return AvError.Unknown;
  const { parts } = compositions.tracks.get(target),
    at = isValid(insertion.at) ? insertion.at : (durationOf(parts) ?? ZERO),
    to = { start: ZERO, duration: from.duration },
    nested = compositions.tracks.find(track);
  // What another composition shows now is taken over, whatever happens to it later.
  const added = nested ? place(nested.parts, from, to) : [{ media: { asset, track }, from, to }];
  await compositions.setParts(target, insertParts(parts, added, at, from.duration));
  return undefined;
}

function installReading(
  { host }: ReadingContext,
  compositions: Compositions,
  segments: Segments,
): void {
  const { tracks } = compositions;
  host.method(TRACK, false, "segments", (self) =>
    host.array(segments.objects(tracks.get(self).parts)),
  );
  host.method(TRACK, false, "segmentForTrackTime:", (self, args) => {
    const time = timeArgument(args, 0),
      part = tracks
        .get(self)
        .parts.find(({ to }) => compare(to.start, time) <= 0 && compare(time, endOf(to)) < 0);
    return part ? (segments.objects([part])[0] ?? 0) : 0;
  });
  host.structure(
    TRACK,
    false,
    "timeRange",
    structureMethod((self, _args, destination) =>
      writeTimeRange(host, destination, ZERO, compositions.length(self)),
    ),
  );
  host.method(TRACK, false, "preferredVolume", (self) => floatBits(tracks.get(self).volume));
  host.method(TRACK, false, "extendedLanguageTag", (self) => {
    const { extendedLanguage } = tracks.get(self);
    return extendedLanguage === undefined ? 0 : host.string(extendedLanguage);
  });
  host.method(TRACK, false, "dealloc", async (self) => {
    await compositions.drop(self);
    await host.deallocAs("AVAssetTrack", self);
  });
}

function installSetters({ host }: ReadingContext, { tracks }: Compositions): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(MUTABLE, false, selector, implementation);
  method("setNaturalTimeScale:", (self, args) => {
    tracks.get(self).timescale = args(Argument.First) | 0;
  });
  method("setPreferredTransform:", (self, args) => {
    tracks.get(self).transform = transformArgument(args, 0);
  });
  method("setPreferredVolume:", (self, args) => {
    tracks.get(self).volume = floatArgument(args, 0);
  });
  const text = (pointer: number) => (pointer ? host.text(pointer) : undefined);
  method("setLanguageCode:", (self, args) => {
    tracks.get(self).language = text(args(Argument.First));
  });
  method("setExtendedLanguageTag:", (self, args) => {
    tracks.get(self).extendedLanguage = text(args(Argument.First));
  });
}

function installEditing(
  context: ReadingContext,
  compositions: Compositions,
  segments: Segments,
): void {
  const { host, maker } = context,
    { tracks } = compositions;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(MUTABLE, false, selector, implementation);
  const outcome = (code: number | undefined, slot: number): number => {
    if (code !== undefined && slot) host.write(slot, host.error(code, AV_ERROR_DOMAIN));
    return Number(code === undefined);
  };
  method("insertTimeRange:ofTrack:atTime:error:", async (self, args) => {
    const span = spanArgument(args, 0),
      track = args(SPAN_WORDS),
      at = timeArgument(args, SPAN_WORDS + 1),
      slot = args(SPAN_WORDS + 1 + TIME_WORDS);
    return outcome(await insertSource(context, compositions, self, { track, span, at }), slot);
  });
  method("insertTimeRanges:ofTracks:atTime:error:", async (self, args) => {
    const [ranges, sources] = [args(Argument.First), args(Argument.Second)],
      slot = args(Argument.Third + TIME_WORDS),
      { items } = maker.media.host,
      list = [...items(sources)];
    let at = timeArgument(args, Argument.Third);
    if (!isValid(at)) at = compositions.length(self);
    for (const [index, value] of [...items(ranges)].entries()) {
      const words = await host.sendStructure(value, "CMTimeRangeValue", [], SPAN_WORDS),
        span = spanArgument((word) => words[word] ?? 0, 0),
        track = list[index] ?? 0;
      const code = await insertSource(context, compositions, self, { track, span, at });
      if (code !== undefined) return outcome(code, slot);
      at = add(at, span.duration);
    }
    return 1;
  });
  method("insertEmptyTimeRange:", (self, args) =>
    compositions.setParts(self, insertEmpty(tracks.get(self).parts, spanArgument(args, 0))),
  );
  method("removeTimeRange:", (self, args) =>
    compositions.setParts(self, removeSpan(tracks.get(self).parts, spanArgument(args, 0))),
  );
  method("scaleTimeRange:toDuration:", (self, args) => {
    const duration = timeArgument(args, SPAN_WORDS);
    return compositions.setParts(
      self,
      scaleSpan(tracks.get(self).parts, spanArgument(args, 0), duration),
    );
  });
  method("validateTrackSegments:error:", (_self, args) => {
    const list = args(Argument.First);
    return outcome(
      segments.problem(list ? maker.media.host.items(list) : []),
      args(Argument.Second),
    );
  });
  method("setSegments:", async (self, args) => {
    const list = args(Argument.First),
      objects = list ? [...maker.media.host.items(list)] : [],
      parts: Part<SegmentSource>[] = [];
    if (segments.problem(objects) !== undefined) return;
    for (const segment of objects) {
      const { from, to } = segments.states.get(segment);
      parts.push({ media: await segments.source(segment), from, to });
    }
    await compositions.setParts(self, parts);
  });
}
/** AVCompositionTrack and AVMutableCompositionTrack. */
export function installCompositionTracks(
  context: ReadingContext,
  compositions: Compositions,
  segments: Segments,
): void {
  installReading(context, compositions, segments);
  installSetters(context, compositions);
  installEditing(context, compositions, segments);
}
