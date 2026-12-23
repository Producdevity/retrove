import { secondsOfTime } from "../../media/core-media-time";
import { MediaFailure } from "../element";
import type { ReadingContext } from "../reading/context";
import { AacEncoder } from "../writing/aac-encoder";
import { PictureEncoder } from "../writing/picture-encoder";
import { aacSettings } from "../settings/sound-settings";
import { isCopied } from "./export-sound";
import { exportSource } from "./export-source";
import type { ExportSource } from "./export-source";
import { WHOLE } from "../timeline/timeline";
import { PASSTHROUGH, PICTURE_PRESETS, presetPictures, soundRate, SOUND_ONLY } from "./presets";

const STEREO = 2;
const BYTE_BITS = 8;
const CD_RATE = 44_100;

async function source(context: ReadingContext, asset: number): Promise<ExportSource | undefined> {
  if (!context.registry.assets.has(asset)) return undefined;
  const request = { asset, preset: "", span: WHOLE, mix: 0, composition: 0, limit: 0 };
  return exportSource(context, request).catch((error: unknown) => {
    if (error instanceof MediaFailure) return undefined;
    throw error;
  });
}
/** Whether a file that takes only AAC can get the sound of an asset. */
async function hasAac({ sounds, span }: ExportSource): Promise<boolean> {
  const [only, ...others] = sounds;
  if (only && !others.length && isCopied(only, span)) return true;
  const settings = aacSettings({ rate: CD_RATE, channels: STEREO });
  return settings.kind === "aac" && !!(await AacEncoder.configuration(settings.aac));
}

/** The presets that work for an asset in this browser. */
export async function compatiblePresets(
  context: ReadingContext,
  asset: number,
  passthrough = false,
): Promise<readonly string[]> {
  const found = await source(context, asset);
  if (!found) return [];
  const { pictures, sounds } = found,
    presets: string[] = [];
  for (const preset of PICTURE_PRESETS.keys())
    if (
      !pictures ||
      (await PictureEncoder.configuration(
        presetPictures(preset, pictures.size, pictures.frameRate),
      ))
    )
      presets.push(preset);
  if (sounds.length && (await hasAac(found))) presets.push(SOUND_ONLY);
  if (passthrough) presets.push(PASSTHROUGH);
  return presets;
}

/** About how large a file gets; zero where that depends on what is copied. */
export function expectedBytes(preset: string, { pictures, sounds, span }: ExportSource): number {
  if (preset === PASSTHROUGH) return 0;
  const video =
      pictures && preset !== SOUND_ONLY
        ? presetPictures(preset, pictures.size, pictures.frameRate).bitRate
        : 0,
    sound = sounds.length ? soundRate(preset, STEREO) : 0;
  return Math.round(((video + sound) * secondsOfTime(span.duration)) / BYTE_BITS);
}
