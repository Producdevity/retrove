import { AvError, MediaType } from "../constants";
import { MediaFailure } from "../element";
import { Argument } from "../../objc/host";
import type { ReadingContext } from "../reading/context";
import { replace } from "../reading/instances";
import { checkSettings, pictureFormat } from "../reading/open-outputs";
import type { OutputState } from "../reading/output-state";
import { timedStream } from "../reading/picture-stream";
import { createOutput, creators, OutputClass, tracksArgument } from "../reading/reader-outputs";
import type { Outputs } from "../reading/reader-outputs";
import type { SampleStream } from "../reading/sample-stream";
import type { Span } from "../timeline/timeline";
import { Compositor } from "./compositor";
import type { VideoLayer } from "./compositor";
import type { CompositionPlan } from "./plans";

/** The plan of a composition that this host can draw. */
export function usablePlan(
  { compositions }: Pick<ReadingContext, "compositions">,
  composition: number,
): CompositionPlan {
  if (compositions.states.find(composition)?.compositor)
    throw new MediaFailure(
      AvError.InvalidVideoComposition,
      "Video compositors of the app's own are not supported",
    );
  const plan = compositions.plan(composition);
  if (!plan)
    throw new MediaFailure(AvError.InvalidVideoComposition, "The video composition is not valid");
  return plan;
}
/** The pictures of the given video tracks. */
export async function videoLayers(
  context: ReadingContext,
  tracks: readonly number[],
): Promise<VideoLayer[]> {
  const layers: VideoLayer[] = [];
  for (const pointer of tracks) {
    const found = await context.timeline(pointer),
      id = context.registry.tracks.get(pointer)?.info.id ?? 0;
    if (found?.kind === "video") layers.push({ id, parts: found.parts });
  }
  return layers;
}

async function openComposition(
  context: ReadingContext,
  { tracks, settings, mix }: OutputState,
  span: Span,
): Promise<SampleStream> {
  const plan = usablePlan(context, mix),
    layers = await videoLayers(context, tracks),
    format = pictureFormat(context, settings);
  return timedStream(context.maker, new Compositor(plan, layers, span), format);
}

/** AVAssetReaderVideoCompositionOutput: tracks put together by a video composition. */
export function installCompositionOutput(context: ReadingContext, outputs: Outputs): void {
  const { host } = context,
    init = "initWithVideoTracks:videoSettings:",
    method = `-[${OutputClass.Composition} ${init}]`;
  creators(
    context,
    OutputClass.Composition,
    { init, factory: "assetReaderVideoCompositionOutputWithVideoTracks:videoSettings:" },
    (self, array, settings) => {
      const tracks = tracksArgument(context, method, array, MediaType.Video);
      checkSettings(context, method, MediaType.Video, settings);
      const made = { mediaType: MediaType.Video, tracks, settings, open: openComposition };
      return createOutput(context, outputs, self, made);
    },
  );
  const get = (selector: string, value: (state: OutputState) => number) =>
    host.method(OutputClass.Composition, false, selector, (self) => value(outputs.get(self)));
  get("videoTracks", ({ tracks }) => host.array(tracks));
  get("videoSettings", ({ settings }) => settings);
  get("videoComposition", ({ mix }) => mix);
  get("customVideoCompositor", () => 0);
  host.method(OutputClass.Composition, false, "setVideoComposition:", (self, args) => {
    const state = outputs.get(self);
    return replace(host, state.mix, args(Argument.First), (kept) => (state.mix = kept));
  });
}
