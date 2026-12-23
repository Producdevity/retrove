import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { MediaType, TimePitch } from "../constants";
import type { Span } from "../timeline/timeline";
import type { ReadingContext } from "./context";
import type { Instances } from "./instances";
import { INTERNAL_INCONSISTENCY, INVALID_ARGUMENT, releaseAll, replace } from "./instances";
import { checkSettings, openMix, openTrack } from "./open-outputs";
import type { OutputState } from "./output-state";
import type { SampleStream } from "./sample-stream";

export const OutputClass = {
  Output: "AVAssetReaderOutput",
  Track: "AVAssetReaderTrackOutput",
  Mix: "AVAssetReaderAudioMixOutput",
  Composition: "AVAssetReaderVideoCompositionOutput",
} as const;
type Open = (context: ReadingContext, state: OutputState, span: Span) => Promise<SampleStream>;
export type Outputs = Instances<OutputState>;

const NOT_STARTED =
  "*** -[AVAssetReaderOutput copyNextSampleBuffer] cannot copy next sample buffer before adding " +
  "this output to an instance of AVAssetReader (using -addOutput:) and calling -startReading on " +
  "that asset reader";

/** Makes the state of an output; it owns its tracks and settings. */
export function createOutput(
  context: ReadingContext,
  outputs: Outputs,
  self: number,
  made: { mediaType: string; tracks: readonly number[]; settings: number; open: Open },
): number {
  const { host } = context;
  return outputs.add(self, {
    mediaType: made.mediaType,
    tracks: made.tracks.map((track) => host.retain(track)),
    settings: made.settings && host.retain(made.settings),
    mix: 0,
    pitch: 0,
    copiesData: true,
    reader: 0,
    stream: undefined,
    ended: false,
    open: (state, span) => made.open(context, state, span),
  });
}

/** Registers `initWith…` and the class method that wraps it. */
export function creators(
  context: ReadingContext,
  name: string,
  selectors: { readonly init: string; readonly factory: string },
  create: (self: number, tracks: number, settings: number) => number,
): void {
  const { host } = context;
  host.method(name, false, selectors.init, (self, args) =>
    create(self, args(Argument.First), args(Argument.Second)),
  );
  host.method(name, true, selectors.factory, (_, args) =>
    host.autorelease(
      create(host.alloc(host.classNamed(name)), args(Argument.First), args(Argument.Second)),
    ),
  );
}

function installTrackOutput(context: ReadingContext, outputs: Outputs): void {
  const { host, registry } = context,
    init = "initWithTrack:outputSettings:",
    method = `-[${OutputClass.Track} ${init}]`;
  creators(
    context,
    OutputClass.Track,
    { init, factory: "assetReaderTrackOutputWithTrack:outputSettings:" },
    (self, track, settings) => {
      const mediaType = registry.tracks.get(track)?.info.mediaType;
      if (!mediaType)
        throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} invalid parameter track`);
      checkSettings(context, method, mediaType, settings);
      return createOutput(context, outputs, self, {
        mediaType,
        tracks: [track],
        settings,
        open: openTrack,
      });
    },
  );
  host.method(OutputClass.Track, false, "track", (self) => outputs.get(self).tracks[0] ?? 0);
  host.method(OutputClass.Track, false, "outputSettings", (self) => outputs.get(self).settings);
}

/** The tracks an output was given, which must all have the type it reads. */
export function tracksArgument(
  { registry, maker }: ReadingContext,
  method: string,
  array: number,
  mediaType: string,
): number[] {
  const tracks = array ? maker.media.host.items(array) : [];
  if (
    !tracks.length ||
    tracks.some((track) => registry.tracks.get(track)?.info.mediaType !== mediaType)
  )
    throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} tracks must all be of the right type`);
  return [...tracks];
}

function installMixOutput(context: ReadingContext, outputs: Outputs): void {
  const { host } = context,
    init = "initWithAudioTracks:audioSettings:",
    method = `-[${OutputClass.Mix} ${init}]`;
  creators(
    context,
    OutputClass.Mix,
    { init, factory: "assetReaderAudioMixOutputWithAudioTracks:audioSettings:" },
    (self, array, settings) => {
      const tracks = tracksArgument(context, method, array, MediaType.Audio);
      checkSettings(context, method, MediaType.Audio, settings);
      const made = { mediaType: MediaType.Audio, tracks, settings, open: openMix };
      return createOutput(context, outputs, self, made);
    },
  );
  const get = (selector: string, value: (state: OutputState) => number) =>
    host.method(OutputClass.Mix, false, selector, (self) => value(outputs.get(self)));
  get("audioTracks", ({ tracks }) => host.array(tracks));
  get("audioSettings", ({ settings }) => settings);
  get("audioMix", ({ mix }) => mix);
  host.method(OutputClass.Mix, false, "setAudioMix:", (self, args) => {
    const state = outputs.get(self);
    return replace(host, state.mix, args(Argument.First), (kept) => (state.mix = kept));
  });
}

/** The output classes; `next` takes a sample from the reader that an output belongs to. */
export function installOutputs(
  context: ReadingContext,
  outputs: Outputs,
  next: (state: OutputState, stream: SampleStream) => Promise<number>,
): void {
  const { host } = context;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(OutputClass.Output, false, selector, implementation);
  method("mediaType", (self) => host.constant(outputs.get(self).mediaType));
  method("alwaysCopiesSampleData", (self) => Number(outputs.get(self).copiesData));
  method("setAlwaysCopiesSampleData:", (self, args) => {
    outputs.get(self).copiesData = !!args(Argument.First);
  });
  method("copyNextSampleBuffer", async (self) => {
    const state = outputs.get(self);
    if (state.stream) return next(state, state.stream);
    if (state.ended) return 0;
    throw new GuestRaise(INTERNAL_INCONSISTENCY, NOT_STARTED);
  });
  method("dealloc", async (self) => {
    const state = outputs.take(self);
    if (state) {
      const { stream } = state;
      state.stream = undefined;
      await stream?.close();
      await releaseAll(host, [...state.tracks, state.settings, state.mix, state.pitch]);
    }
    host.destroy(self);
  });
  for (const name of [OutputClass.Track, OutputClass.Mix]) {
    host.method(
      name,
      false,
      "audioTimePitchAlgorithm",
      (self) => outputs.get(self).pitch || host.constant(TimePitch.Spectral),
    );
    host.method(name, false, "setAudioTimePitchAlgorithm:", (self, args) => {
      const state = outputs.get(self);
      return replace(host, state.pitch, args(Argument.First), (kept) => (state.pitch = kept));
    });
  }
  installTrackOutput(context, outputs);
  installMixOutput(context, outputs);
}
