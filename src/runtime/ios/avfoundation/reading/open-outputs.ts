import { tag, LINEAR_PCM } from "../../../audio/files/audio-file-format";

import { AvError, MediaType } from "../constants";
import { MediaFailure } from "../element";
import { isPictureFormat, PixelCode } from "../frames/pixels";
import type { Settings } from "../settings/dictionary";
import { readSettings } from "../settings/dictionary";
import { PictureKey, SoundKey } from "../settings/keys";
import { pcmOutput } from "../settings/pcm";
import type { PcmOutput } from "../settings/pcm";
import { SoundMixer } from "../sound/mixer";
import type { SoundMedia } from "../sound/sound-media";
import { TimelineSound } from "../sound/timeline-sound";
import type { TrackTimeline } from "../timeline/library";
import type { Span, Timeline } from "../timeline/timeline";
import { GuestRaise } from "../../objc/guest-raise";
import type { ReadingContext } from "./context";
import { INVALID_ARGUMENT } from "./instances";
import type { PictureFormat } from "./make-samples";
import type { OutputState } from "./output-state";
import { pictureStream, videoPacketStream } from "./picture-stream";
import type { SampleStream } from "./sample-stream";
import { packetStream, pcmStream } from "./sound-stream";

const DEFAULT_SOUND = { rate: 44100, channels: 2 } as const;
const UNREADABLE = "The track cannot be read";

async function timeline(context: ReadingContext, track: number): Promise<TrackTimeline> {
  const found = await context.timeline(track);
  if (!found) throw new MediaFailure(AvError.DecoderNotFound, UNREADABLE);
  return found;
}
/** The rate and channels of the first sound in a track. */
export function soundFormat(parts: Timeline<SoundMedia>) {
  const media = parts.find((part) => part.media)?.media;
  return media ? { rate: media.rate, channels: media.channels } : DEFAULT_SOUND;
}
export const LINEAR_SETTINGS: Settings = {
  has: (key) => key === SoundKey.Format,
  number: (key) => (key === SoundKey.Format ? LINEAR_PCM : undefined),
  flag: () => false,
  text: () => undefined,
  object: () => 0,
};
function pcm(settings: Settings, source: { rate: number; channels: number }): PcmOutput {
  const output = pcmOutput(settings, source);
  if (!output) throw new MediaFailure(AvError.Unknown, "The sound format is not supported");
  return output;
}

export function pictureFormat({ maker }: ReadingContext, settings: number): PictureFormat {
  const attributes = maker.attributes(settings);
  if (!attributes) throw new MediaFailure(AvError.Unknown, "The pixel buffers cannot be made");
  return {
    code: attributes.format ?? PixelCode.Video,
    width: attributes.width,
    height: attributes.height,
    attributes,
  };
}

/** The samples of an AVAssetReaderTrackOutput. */
export async function openTrack(
  context: ReadingContext,
  { tracks, settings }: OutputState,
  span: Span,
): Promise<SampleStream> {
  const { maker } = context,
    track = await timeline(context, tracks[0] ?? 0);
  if (track.kind === "video")
    return settings
      ? pictureStream(maker, track.parts, span, pictureFormat(context, settings))
      : videoPacketStream(maker, track.parts, span);
  const compressed = track.parts.some(({ media }) => media?.packets);
  if (!settings && compressed) return packetStream(maker, track.parts, span);
  const wanted = settings ? readSettings(maker.media.host, settings) : LINEAR_SETTINGS,
    output = pcm(wanted, soundFormat(track.parts)),
    sound = new TimelineSound(track.parts, span, output.rate, output.channels);
  return pcmStream(maker, sound, sound.ranges, output);
}

/** The samples of an AVAssetReaderAudioMixOutput. */
export async function openMix(
  context: ReadingContext,
  { tracks, settings, mix }: OutputState,
  span: Span,
): Promise<SampleStream> {
  const { maker, mixes, registry } = context,
    sounds: { id: number; parts: Timeline<SoundMedia> }[] = [];
  for (const pointer of tracks) {
    const found = await timeline(context, pointer);
    if (found.kind === "sound")
      sounds.push({ id: registry.tracks.get(pointer)?.info.id ?? 0, parts: found.parts });
  }
  const wanted = settings ? readSettings(maker.media.host, settings) : LINEAR_SETTINGS,
    output = pcm(wanted, soundFormat(sounds[0]?.parts ?? []));
  const mixed = sounds.map(({ id, parts }) => ({
    sound: new TimelineSound(parts, span, output.rate, output.channels),
    volume: mixes.track(mix, id).volume,
  }));
  const mixer = new SoundMixer(mixed, output.rate, output.channels),
    { range } = mixer;
  return pcmStream(maker, mixer, range ? [range] : [], output);
}

const raise = (reason: string): never => {
  throw new GuestRaise(INVALID_ARGUMENT, reason);
};
/** Raises for settings that iOS refuses when an output is made. */
export function checkSoundSettings(
  context: ReadingContext,
  method: string,
  settings: number,
): void {
  if (!settings) return;
  const read = readSettings(context.maker.media.host, settings);
  if (!read.has(SoundKey.Format))
    raise(`*** ${method} audio output settings must contain a value for AVFormatIDKey`);
  if (read.number(SoundKey.Format) !== tag("lpcm"))
    raise(`*** ${method} AVAssetReaderOutput does not support compressed output`);
  if (!pcmOutput(read, DEFAULT_SOUND))
    raise(`*** ${method} The output settings describe no linear PCM format`);
}
export function checkPictureSettings(
  context: ReadingContext,
  method: string,
  settings: number,
): void {
  if (!settings) return;
  if (readSettings(context.maker.media.host, settings).has(PictureKey.Codec))
    raise(`*** ${method} AVAssetReaderOutput does not support compressed output`);
  const attributes = context.maker.attributes(settings);
  if (!attributes || !isPictureFormat(attributes.format ?? PixelCode.Video))
    raise(`*** ${method} The output settings name an unsupported pixel format`);
}
export const checkSettings = (
  context: ReadingContext,
  method: string,
  mediaType: string,
  settings: number,
): void =>
  mediaType === MediaType.Video
    ? checkPictureSettings(context, method, settings)
    : checkSoundSettings(context, method, settings);
