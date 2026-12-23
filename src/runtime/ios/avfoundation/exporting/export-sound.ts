import { AAC } from "../../../audio/codecs/mpeg-decoder";
import { readPacketList } from "../../../audio/files/packets/packet-bytes";
import { mixedSound } from "../composition/play-movie";
import { AvError } from "../constants";
import { TrackFile } from "../container/writing/movie-file";
import { aacEntry } from "../container/writing/sound-entry";
import { TimedSamples } from "../container/writing/timed-samples";
import { MediaFailure } from "../element";
import type { ReadingContext } from "../reading/context";
import { LINEAR_SETTINGS } from "../reading/open-outputs";
import { packetRange } from "../reading/sound-stream";
import type { SoundLayer } from "../mixing/mix-tracks";
import { pcmOutput } from "../settings/pcm";
import { aacSettings } from "../settings/sound-settings";
import type { SoundSettings } from "../settings/sound-settings";
import { clip, ticks, toTrack } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import { compare } from "../../media/time/arithmetic";
import { AacEncoder } from "../writing/aac-encoder";
import { soundTrack } from "../writing/sinks";
import type { Progress } from "./export-pictures";

const MIX_FRAMES = 0x8000;
const PACKETS_AT_ONCE = 64;
/** Packets that a decoder reads before the first one that is heard. */
const WARMING_PACKETS = 1;

export interface SoundRequest {
  readonly layers: readonly (SoundLayer & { readonly language: string })[];
  readonly span: Span;
  /** Whether the file can hold uncompressed sound. */
  readonly pcm: boolean;
  readonly bitRate: (channels: number) => number;
}

/** The one piece of AAC that a track plays at its own speed and full volume. */
function copiedPart({ parts, volume, tap }: SoundLayer, span: Span) {
  const [part, ...others] = clip(parts, span);
  return part?.media?.packets?.format.format === AAC &&
    !others.length &&
    !tap &&
    volume.plain &&
    !compare(part.from.duration, part.to.duration)
    ? { part, packets: part.media.packets }
    : undefined;
}
export const isCopied = (layer: SoundLayer, span: Span): boolean => !!copiedPart(layer, span);

/** A track with the packets of another one, or undefined where the sound has to change. */
export async function copySound(
  layer: SoundRequest["layers"][number],
  span: Span,
): Promise<TimedSamples | undefined> {
  const found = copiedPart(layer, span);
  if (!found?.packets.cookie) return undefined;
  const { record, format, cookie } = found.packets,
    { first, end, priming } = packetRange(found.part, found.packets),
    timescale = Math.round(format.rate),
    samples = new TimedSamples(
      new TrackFile({ handler: "soun", timescale, language: layer.language }),
    ),
    description = samples.track.describe(aacEntry(format, cookie));
  for (let at = Math.max(0, first - WARMING_PACKETS); at < end; at += PACKETS_AT_ONCE) {
    const packets = await readPacketList(record, at, Math.min(PACKETS_AT_ONCE, end - at));
    packets.forEach((packet, index) =>
      samples.add({
        data: new Blob([Uint8Array.from(packet)]),
        count: 1,
        presentation: toTrack(
          found.part,
          ticks((at + index) * format.packetFrames - priming, timescale),
        ),
        duration: format.packetFrames,
        key: true,
        description,
      }),
    );
  }
  return samples;
}

/** AAC where the browser encodes it, and uncompressed sound where the file takes that. */
async function mixFormat(
  { pcm, bitRate }: SoundRequest,
  format: { readonly rate: number; readonly channels: number },
): Promise<SoundSettings> {
  const aac = aacSettings(format, bitRate(format.channels)),
    linear = pcmOutput(LINEAR_SETTINGS, format);
  if (aac.kind === "aac" && (await AacEncoder.configuration(aac.aac))) return aac;
  if (pcm && linear) return { kind: "pcm", pcm: linear };
  throw new MediaFailure(AvError.EncoderNotFound, "The browser cannot encode AAC");
}
/** One track with the sound of all of them; undefined where there is none. */
export async function mixSound(
  context: ReadingContext,
  request: SoundRequest,
  progress: Progress,
): Promise<TimedSamples | undefined> {
  const { layers, span } = request,
    sound = await mixedSound(context, layers, span);
  if (!sound) return undefined;
  const { mixer } = sound,
    { start, end } = mixer.range ?? { start: 0, end: 0 },
    { target, samples } = await soundTrack(await mixFormat(request, sound), {
      handler: "soun",
      language: layers[0]?.language,
    });
  try {
    for (let at = start; at < end; at += MIX_FRAMES) {
      progress((at - start) / (end - start));
      await target.write(await mixer.read(at, Math.min(MIX_FRAMES, end - at)), at);
    }
    await target.finish();
  } finally {
    target.close();
    await mixer.close();
  }
  return samples;
}
