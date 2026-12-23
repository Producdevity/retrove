import { Argument } from "../objc/host";
import type { GuestArguments, HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { createAsset } from "./asset";
import {
  AvClass,
  AV_ERROR_DOMAIN,
  FAILED_TO_END_ERROR_KEY,
  ItemStatus,
  PlayerNotification,
} from "./constants";
import type { AvHost } from "./host";
import { optional } from "./optional";
import { installItemExtras, releaseItemExtras, storeLoadedKeys } from "./item-extras";
import { watchMetadata } from "../media/timed-cues";
import { TIMED_METADATA } from "./item-extras";
import { ItemMedia } from "./item-media";
import { installItemTracks } from "./item-tracks";
import type { ItemChange } from "./item-media";
import {
  INVALID_TIME,
  readTime,
  secondsTime,
  timeSeconds,
  writeTime,
  writeSize,
  writeTimeRange,
  TIME_WORDS,
} from "./time";
import type { AvRegistry, ItemState } from "./state";

const RANGE_STRUCT = "valueWithCMTimeRange:";
/** Item properties that observers see change, by the element event that changes them. */
const OBSERVED: readonly ItemChange[] = [
  "duration",
  "presentationSize",
  "loadedTimeRanges",
  "playbackLikelyToKeepUp",
  "playbackBufferEmpty",
  "playbackBufferFull",
];

function createItem(host: AvHost, registry: AvRegistry, self: number, asset: number): number {
  const assetState = registry.asset(asset);
  const media: ItemMedia = new ItemMedia({
    video: host.createVideo(),
    source: assetState.source.href(),
    picture: assetState.source.picture(),
    resume: (needed) => host.resume.set(media, needed),
    diagnostic: (message, details) => host.note(message, details),
  });
  const state: ItemState = {
    asset: host.retain(asset),
    media,
    status: ItemStatus.Unknown,
    error: 0,
    likelyToKeepUp: false,
    bufferEmpty: true,
    bufferFull: false,
    forwardEnd: INVALID_TIME,
    reverseEnd: INVALID_TIME,
    props: new Map(),
    selected: new Map(),
    seekWaitsForComposition: false,
    outputs: [],
    tracks: [],
  };
  registry.items.set(self, state);
  media.subscribe((change) => deliver(host, registry, self, change));
  watchMetadata(media.surface, () => host.later(() => tellMetadata(host, registry, self)));
  return self;
}

/** Moves a media change to the guest's main turn, where apps can observe it. */
function deliver(host: AvHost, registry: AvRegistry, self: number, change: ItemChange): void {
  host.later(async () => {
    const state = registry.items.get(self);
    if (!state) return;
    const { media } = state;
    if (change === "status") {
      await host.changeValue(self, "status", () => {
        state.status = media.status;
        if (media.failure && !state.error)
          state.error = host.retain(host.error(media.failure.code, AV_ERROR_DOMAIN));
      });
    } else if (change === "ended") await host.post(PlayerNotification.DidPlayToEnd, self);
    else if (change === "failedToEnd" && state.error)
      await host.postWithObject(
        PlayerNotification.FailedToPlayToEnd,
        self,
        FAILED_TO_END_ERROR_KEY,
        state.error,
      );
    else if (change === "stalled") await host.post(PlayerNotification.Stalled, self);
    else if (change === "seeked") return;
    else if (OBSERVED.includes(change)) await host.changeValue(self, change, () => publish(state));
  });
}

/** Brings `timedMetadata` up to date with the stream. */
async function tellMetadata(host: AvHost, registry: AvRegistry, self: number): Promise<void> {
  const state = registry.items.get(self);
  if (!state) return;
  const items = await optional(
      host,
      () => import("./metadata/timed-metadata"),
      ({ timedItems }) => timedItems(host, registry, state.media.surface),
      () => 0,
    ),
    previous = state.props.get(TIMED_METADATA) ?? 0;
  await host.changeValue(self, TIMED_METADATA, () => {
    if (items) state.props.set(TIMED_METADATA, host.retain(items));
    else state.props.delete(TIMED_METADATA);
  });
  if (previous) await host.release(previous);
}

function publish(state: ItemState): void {
  const { media } = state;
  state.likelyToKeepUp = media.likelyToKeepUp;
  state.bufferEmpty = media.bufferEmpty;
  state.bufferFull = media.bufferFull;
}

async function seek(
  host: AvHost,
  registry: AvRegistry,
  self: number,
  args: GuestArguments,
  completion: number,
): Promise<void> {
  const { media } = registry.item(self);
  const block = completion ? await host.copyBlock(completion) : 0;
  const finished = await media.seek(timeSeconds(readTime(args, Argument.First)));
  if (!block) return;
  host.later(async () => {
    try {
      await host.callBlock(block, [Number(finished)]);
    } finally {
      await host.releaseBlock(block);
    }
  });
}

function installSeeking(host: AvHost, registry: AvRegistry): void {
  const SEEK_WORDS = TIME_WORDS;
  const TOLERANCE_WORDS = SEEK_WORDS + SEEK_WORDS;
  const variants = [
    ["seekToTime:", 0],
    ["seekToTime:completionHandler:", SEEK_WORDS],
    ["seekToTime:toleranceBefore:toleranceAfter:", 0],
    ["seekToTime:toleranceBefore:toleranceAfter:completionHandler:", SEEK_WORDS + TOLERANCE_WORDS],
  ] as const;
  for (const [selector, handler] of variants)
    host.method(AvClass.Item, false, selector, (self, args) => {
      void seek(host, registry, self, args, handler === 0 ? 0 : args(handler));
    });
  host.method(AvClass.Item, false, "cancelPendingSeeks", (self) => {
    registry.item(self).media.cancelSeeks();
  });
}

function installFactories(host: AvHost, registry: AvRegistry): void {
  const fromURL = (self: number, url: number) => {
    const asset = createAsset(host, registry, host.alloc(host.classNamed(AvClass.UrlAsset)), url);
    const item = createItem(host, registry, self, asset);
    void host.release(asset);
    return item;
  };
  const make = (self: number, args: GuestArguments, asset: boolean, keys: boolean): number => {
    const argument = args(Argument.First);
    const item = asset ? createItem(host, registry, self, argument) : fromURL(self, argument);
    if (keys) storeLoadedKeys(host, registry, item, args(Argument.Second));
    return item;
  };
  for (const [selector, asset, keys] of [
    ["playerItemWithURL:", false, false],
    ["playerItemWithAsset:", true, false],
    ["playerItemWithAsset:automaticallyLoadedAssetKeys:", true, true],
  ] as const)
    host.method(AvClass.Item, true, selector, (klass, args) =>
      host.autorelease(make(host.alloc(klass), args, asset, keys)),
    );
  for (const [selector, asset, keys] of [
    ["initWithURL:", false, false],
    ["initWithAsset:", true, false],
    ["initWithAsset:automaticallyLoadedAssetKeys:", true, true],
  ] as const)
    host.method(AvClass.Item, false, selector, (self, args) => make(self, args, asset, keys));
}

function installState(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Item, false, selector, implementation);
  method("asset", (self) => registry.item(self).asset);
  method("status", (self) => registry.item(self).status);
  method("error", (self) => registry.item(self).error);
  method("isPlaybackLikelyToKeepUp", (self) => Number(registry.item(self).likelyToKeepUp));
  method("isPlaybackBufferEmpty", (self) => Number(registry.item(self).bufferEmpty));
  method("isPlaybackBufferFull", (self) => Number(registry.item(self).bufferFull));
  for (const flag of ["canPlayReverse", "canPlayFastReverse", "canPlaySlowReverse"])
    method(flag, () => 0);
  for (const flag of ["canPlayFastForward", "canPlaySlowForward"]) method(flag, () => 1);
  for (const flag of ["canStepForward", "canStepBackward"]) method(flag, () => 0);
  for (const name of ["loadedTimeRanges", "seekableTimeRanges"])
    method(name, async (self) => {
      const { media } = registry.item(self);
      const ranges =
        name === "loadedTimeRanges"
          ? media.loadedRanges()
          : Number.isFinite(media.duration)
            ? [{ start: 0, duration: media.duration }]
            : [];
      const values: number[] = [];
      for (const range of ranges) values.push(await rangeValue(host, range.start, range.duration));
      return host.array(values);
    });
}

async function rangeValue(host: AvHost, start: number, duration: number): Promise<number> {
  const words: number[] = [];
  writeTimeRange(
    { write: (_, value) => void words.push(value) },
    0,
    secondsTime(start),
    secondsTime(duration),
  );
  const value = await host.send(host.classNamed(AvClass.Value), RANGE_STRUCT, words);
  return typeof value === "number" ? value : 0;
}

export function installItems(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.Item, AvClass.Object);
  installFactories(host, registry);
  installState(host, registry);
  installSeeking(host, registry);
  installItemExtras(host, registry, (self, asset) => createItem(host, registry, self, asset));
  installItemTracks(host, registry);
  host.structure(
    AvClass.Item,
    false,
    "duration",
    structureMethod((self, _args, destination) => {
      const { media } = registry.item(self);
      writeTime(host, destination, secondsTime(media.duration));
    }),
  );
  host.structure(
    AvClass.Item,
    false,
    "currentTime",
    structureMethod((self, _args, destination) => {
      writeTime(host, destination, secondsTime(registry.item(self).media.seconds));
    }),
  );
  host.structure(
    AvClass.Item,
    false,
    "presentationSize",
    structureMethod((self, _args, destination) => {
      const { size } = registry.item(self).media;
      writeSize(host, destination, size.width, size.height);
    }),
  );
  host.method(AvClass.Item, false, "dealloc", async (self) => {
    const state = registry.items.get(self);
    registry.items.delete(self);
    if (state) {
      state.media.close();
      await host.release(state.asset);
      await host.release(state.error);
      await releaseItemExtras(host, state);
    }
    host.destroy(self);
  });
}
