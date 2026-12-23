import { LINEAR_PCM, tag } from "../../../audio/files/audio-file-format";
import type { MediaHost } from "../../media/objects/media-host";
import { readSettings } from "./dictionary";
import { SoundKey } from "./keys";
import { pcmOutput } from "./pcm";
import type { PcmOutput } from "./pcm";
import type { BadSettings } from "./picture-settings";

const AAC = tag("aac ");
const CHANNEL_BIT_RATE = 64000;

export interface AacSettings {
  readonly rate: number;
  readonly channels: number;
  readonly bitRate: number;
}
export type SoundSettings =
  | { readonly kind: "pcm"; readonly pcm: PcmOutput }
  | { readonly kind: "aac"; readonly aac: AacSettings };

export const aacSettings = (
  { rate, channels }: Pick<AacSettings, "rate" | "channels">,
  bitRate = CHANNEL_BIT_RATE * channels,
): SoundSettings => ({ kind: "aac", aac: { rate, channels, bitRate } });

/** Settings for sound that is written; undefined for a codec that no browser encodes. */
export function readSoundSettings(
  host: MediaHost,
  dictionary: number,
): SoundSettings | BadSettings | undefined {
  const settings = readSettings(host, dictionary),
    [rate, channels] = [settings.number(SoundKey.Rate), settings.number(SoundKey.Channels)],
    format = settings.number(SoundKey.Format);
  if (format === undefined) return { key: SoundKey.Format };
  if (!rate || rate < 0) return { key: SoundKey.Rate };
  if (!channels || channels < 0) return { key: SoundKey.Channels };
  if (format === LINEAR_PCM) {
    const pcm = pcmOutput(settings, { rate, channels });
    return pcm && !settings.flag(SoundKey.Planar) ? { kind: "pcm", pcm } : { key: SoundKey.Bits };
  }
  if (format !== AAC) return undefined;
  const each = settings.number(SoundKey.ChannelBitRate);
  return aacSettings(
    { rate, channels },
    settings.number(SoundKey.BitRate) ?? (each ? each * channels : undefined),
  );
}
