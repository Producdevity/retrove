import { replyLater } from "../../services/host";
import { GuestRaise } from "../../objc/guest-raise";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { structureMethod } from "../../uikit/host";
import { trackObjects } from "../asset";
import { AV_ERROR_DOMAIN, AvError, MediaType } from "../constants";
import type { ReadingContext } from "../reading/context";
import { floatArguments, SPAN_WORDS, spanArgument, timeArgument } from "../reading/guest-values";
import { INVALID_ARGUMENT } from "../reading/instances";
import { TIME_WORDS, writeSize, writeTime } from "../time";
import { insertEmpty, removeSpan, scaleSpan } from "../timeline/editing";
import { isValid } from "../../media/time/arithmetic";
import type { Span } from "../timeline/timeline";
import { Compositions } from "./composition-state";
import type { SourceParts } from "./composition-state";
import { installSegments, Segments } from "./segments";
import { insertSource, installCompositionTracks } from "./tracks";

const COMPOSITION = "AVComposition";
const MUTABLE = "AVMutableComposition";
const ANY_TRACK = 0;

/** A composition with the tracks of another, which later changes do not touch. */
async function copyComposition(
  context: ReadingContext,
  compositions: Compositions,
  source: number,
  className: string,
): Promise<number> {
  const { host } = context,
    copy = compositions.create(host.alloc(host.classNamed(className)));
  compositions.states.get(copy).size = compositions.states.get(source).size;
  for (const track of compositions.trackPointers(source)) {
    const { id, mediaType, parts, ...rest } = compositions.tracks.get(track),
      made = compositions.addTrack(copy, mediaType, id);
    Object.assign(compositions.tracks.get(made), rest);
    await compositions.setParts(made, parts);
  }
  return copy;
}

/** Puts a span of all tracks of an asset into tracks of the same kinds, which are made as needed. */
async function insertAsset(
  context: ReadingContext,
  compositions: Compositions,
  self: number,
  args: GuestArguments,
): Promise<number | undefined> {
  const { host, registry } = context,
    span = spanArgument(args, 0),
    asset = args(SPAN_WORDS),
    time = timeArgument(args, SPAN_WORDS + 1);
  if (!registry.assets.has(asset))
    throw new GuestRaise(
      INVALID_ARGUMENT,
      "*** -[AVMutableComposition insertTimeRange:ofAsset:atTime:error:] invalid parameter asset",
    );
  const sources = (await trackObjects(host, registry, asset)).filter((track) => {
      const type = registry.tracks.get(track)?.info.mediaType;
      return type === MediaType.Video || type === MediaType.Audio;
    }),
    at = isValid(time) ? time : compositions.duration(self),
    free = new Set(compositions.trackPointers(self));
  for (const track of sources) {
    const type = registry.tracks.get(track)?.info.mediaType ?? "",
      known = [...free].find((entry) => compositions.tracks.get(entry).mediaType === type),
      target = known ?? compositions.addTrack(self, type, ANY_TRACK);
    free.delete(target);
    const code = await insertSource(context, compositions, target, { track, span, at });
    if (code !== undefined) return code;
  }
  for (const track of free)
    await compositions.setParts(
      track,
      insertEmpty(compositions.tracks.get(track).parts, { start: at, duration: span.duration }),
    );
  return sources.length ? undefined : AvError.OperationNotSupportedForAsset;
}

function installObjects(context: ReadingContext, compositions: Compositions): void {
  const { host } = context;
  host.method(COMPOSITION, false, "init", (self) => compositions.create(self));
  host.method(MUTABLE, true, "composition", () =>
    host.autorelease(compositions.create(host.alloc(host.classNamed(MUTABLE)))),
  );
  for (const [selectors, name] of [
    [["copy", "copyWithZone:"], COMPOSITION],
    [["mutableCopy", "mutableCopyWithZone:"], MUTABLE],
  ] as const)
    for (const selector of selectors)
      host.method(COMPOSITION, false, selector, (self) =>
        copyComposition(context, compositions, self, name),
      );
  host.structure(
    COMPOSITION,
    false,
    "naturalSize",
    structureMethod((self, _args, destination) => {
      const { width, height } = compositions.size(self);
      writeSize(host, destination, width, height);
    }),
  );
  host.structure(
    COMPOSITION,
    false,
    "duration",
    structureMethod((self, _args, destination) =>
      writeTime(host, destination, compositions.duration(self)),
    ),
  );
  host.method(COMPOSITION, false, "dealloc", async (self) => {
    compositions.states.take(self);
    await host.deallocAs("AVAsset", self);
  });
}

function installEditing(context: ReadingContext, compositions: Compositions): void {
  const { host, registry } = context;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(MUTABLE, false, selector, implementation);
  method("setNaturalSize:", (self, args) => {
    const [width = 0, height = 0] = floatArguments(args, 0, Argument.Third);
    compositions.states.get(self).size = { width, height };
  });
  method("addMutableTrackWithMediaType:preferredTrackID:", (self, args) => {
    const type = host.text(args(Argument.First));
    return compositions.addTrack(self, type, args(Argument.Second) | 0);
  });
  method("removeTrack:", (self, args) => compositions.removeTrack(self, args(Argument.First)));
  method("mutableTrackCompatibleWithTrack:", (self, args) => {
    const type = registry.tracks.get(args(Argument.First))?.info.mediaType;
    return (
      compositions
        .trackPointers(self)
        .find((track) => compositions.tracks.get(track).mediaType === type) ?? 0
    );
  });
  method("insertTimeRange:ofAsset:atTime:error:", async (self, args) => {
    const slot = args(SPAN_WORDS + 1 + TIME_WORDS),
      code = await insertAsset(context, compositions, self, args);
    if (code !== undefined && slot) host.write(slot, host.error(code, AV_ERROR_DOMAIN));
    return Number(code === undefined);
  });
  method("insertTimeRange:ofAsset:atTime:completionHandler:", async (self, args) => {
    const block = args(SPAN_WORDS + 1 + TIME_WORDS),
      code = await insertAsset(context, compositions, self, args);
    await replyLater(host, block, () => [
      Number(code === undefined),
      code === undefined ? 0 : host.error(code, AV_ERROR_DOMAIN),
    ]);
  });
  const changeAll = async (
    self: number,
    change: (parts: SourceParts) => SourceParts,
  ): Promise<void> => {
    for (const track of compositions.trackPointers(self))
      await compositions.setParts(track, change(compositions.tracks.get(track).parts));
  };
  const spanned = (change: (parts: SourceParts, span: Span) => SourceParts): HostMethod => {
    return (self, args) => {
      const span = spanArgument(args, 0);
      return changeAll(self, (parts) => change(parts, span));
    };
  };
  method("insertEmptyTimeRange:", spanned(insertEmpty));
  method("removeTimeRange:", spanned(removeSpan));
  method("scaleTimeRange:toDuration:", (self, args) => {
    const span = spanArgument(args, 0),
      duration = timeArgument(args, SPAN_WORDS);
    return changeAll(self, (parts) => scaleSpan(parts, span, duration));
  });
}

/** AVComposition and AVMutableComposition: assets put together from parts of others. */
export function installCompositions(context: ReadingContext): void {
  const compositions = new Compositions(context),
    segments = new Segments(context);
  installObjects(context, compositions);
  installEditing(context, compositions);
  installCompositionTracks(context, compositions, segments);
  installSegments(context, segments);
}
