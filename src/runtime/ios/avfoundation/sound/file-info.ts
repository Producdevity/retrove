import type { AssetInfo } from "../asset-source";
import { MediaType } from "../constants";
import { probeTracks, UNDETERMINED_LANGUAGE, IDENTITY_TRANSFORM } from "../track-probe";
import { fileSound } from "./sound-media";

/** What a file that the browser cannot play holds, or undefined when it is no media at all. */
export async function unplayableInfo(file: Blob): Promise<AssetInfo | undefined> {
  const tracks = await probeTracks(file).catch(() => []);
  if (tracks.length) {
    const picture = tracks.find(({ mediaType }) => mediaType === MediaType.Video);
    return {
      duration: Math.max(...tracks.map(({ duration }) => duration)),
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      tracks,
      playable: false,
    };
  }
  const media = (await fileSound(file))[0]?.media;
  if (!media) return undefined;
  const duration = media.frames / media.rate;
  return {
    duration,
    width: 0,
    height: 0,
    playable: false,
    tracks: [
      {
        id: 1,
        mediaType: MediaType.Audio,
        enabled: true,
        width: 0,
        height: 0,
        timescale: media.rate,
        duration,
        frameRate: 0,
        transform: IDENTITY_TRANSFORM,
        dataBytes: file.size,
        language: UNDETERMINED_LANGUAGE,
      },
    ],
  };
}
