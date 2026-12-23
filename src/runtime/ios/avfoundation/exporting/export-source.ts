import type { Tag } from "../metadata/tags";
import { secondsOfTime } from "../../media/core-media-time";
import { ZERO_TIME } from "../../media/time/rational";
import { maximum } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { trackObjects } from "../asset";
import { usablePlan, videoLayers } from "../compositing/composition-output";
import type { VideoLayer } from "../compositing/compositor";
import type { CompositionPlan } from "../compositing/plans";
import { AvError, MediaType } from "../constants";
import { MediaFailure } from "../element";
import { trackPicture } from "../frames/geometry";
import type { Size } from "../frames/geometry";
import type { SoundLayer } from "../mixing/mix-tracks";
import type { ReadingContext } from "../reading/context";
import { durationOf, intersection } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import type { TrackTransform } from "../track-probe";

/** What an export session was told to make a file of. */
export interface ExportRequest {
  readonly asset: number;
  readonly preset: string;
  readonly span: Span;
  /** An AVAudioMix and an AVVideoComposition, or zero. */
  readonly mix: number;
  readonly composition: number;
  /** The most bytes the file should have, or zero. */
  readonly limit: number;
  /** What the file says about itself. */
  readonly tags?: readonly Tag[];
}
export interface ExportPictures {
  readonly layers: readonly VideoLayer[];
  readonly plan: CompositionPlan | undefined;
  readonly size: Size;
  readonly transform: TrackTransform | undefined;
  readonly frameRate: number;
}
export interface ExportSource {
  readonly span: Span;
  readonly pictures: ExportPictures | undefined;
  readonly sounds: readonly (SoundLayer & { readonly language: string })[];
}

/** The plan of a composition that can be exported, which the size of the video follows. */
function exportPlan(context: ReadingContext, composition: number): CompositionPlan | undefined {
  if (!composition) return undefined;
  if (context.compositions.states.find(composition)?.tool)
    throw new MediaFailure(
      AvError.InvalidVideoComposition,
      "Core Animation layers cannot be drawn into an exported video",
    );
  return usablePlan(context, composition);
}
async function pictures(
  context: ReadingContext,
  tracks: readonly number[],
  composition: number,
): Promise<ExportPictures | undefined> {
  const layers = await videoLayers(context, tracks),
    [layer] = layers,
    first = layer?.parts.find(({ media }) => media)?.media,
    info = context.registry.tracks.get(tracks[0] ?? 0)?.info,
    plan = exportPlan(context, composition);
  if (!layer || !first || !info) return undefined;
  if (plan) {
    const frameRate = 1 / secondsOfTime(plan.frame);
    return { layers, plan, size: plan.size, transform: undefined, frameRate };
  }
  const shown = trackPicture(first.track),
    { samples, timescale } = first.track,
    seconds = ((samples.decode.at(-1) ?? 0) + (samples.duration.at(-1) ?? 0)) / timescale;
  return {
    layers: [layer],
    plan,
    size: shown.width && shown.height ? shown : first,
    transform: info.transform,
    frameRate: seconds ? Math.round(samples.count / seconds) : 0,
  };
}

/** The tracks of an asset that an export shows, and the time it covers. */
export async function exportSource(
  context: ReadingContext,
  { asset, span, mix, composition }: ExportRequest,
): Promise<ExportSource> {
  const { host, registry } = context,
    tracks = (await trackObjects(host, registry, asset)).flatMap((pointer) => {
      const info = registry.tracks.get(pointer)?.info;
      return info?.enabled ? [{ pointer, info }] : [];
    }),
    sounds: (SoundLayer & { readonly language: string })[] = [],
    ends: Time[] = [];
  for (const { pointer, info } of tracks) {
    if (info.mediaType !== MediaType.Video && info.mediaType !== MediaType.Audio) continue;
    const found = await context.timeline(pointer);
    if (!found) throw new MediaFailure(AvError.DecoderNotFound, "A track cannot be read");
    ends.push(durationOf<unknown>(found.parts) ?? ZERO_TIME);
    if (found.kind === "sound" && found.parts.some(({ media }) => media))
      sounds.push({
        parts: found.parts,
        language: info.language,
        ...context.mixes.track(mix, info.id),
      });
  }
  const duration = ends.reduce((longest, end) => maximum(longest, end), ZERO_TIME),
    whole = intersection(span, { start: ZERO_TIME, duration });
  if (!whole)
    throw new MediaFailure(AvError.InvalidSourceMedia, "The asset has nothing in the time range");
  const videos = tracks
    .filter(({ info }) => info.mediaType === MediaType.Video)
    .map(({ pointer }) => pointer);
  return { span: whole, pictures: await pictures(context, videos, composition), sounds };
}
