import type { Size } from "../frames/geometry";
import type { PictureSettings } from "../settings/picture-settings";
import { pictureSettings } from "../settings/picture-settings";
import presets from "./presets.json";
import { FileType } from "../writing/file-types";

const PREFIX = "AVAssetExportPreset";
export const PASSTHROUGH = `${PREFIX}Passthrough`;
export const SOUND_ONLY = `${PREFIX}AppleM4A`;
const EVEN = 2;

/** How a preset encodes, with bits in a second for the video and for each channel of the sound. */
interface Preset {
  /** The box that the longer and the shorter side fit in; undefined for the size of the source. */
  readonly bounds?: { readonly long: number; readonly short: number };
  /** Undefined for what suits the size. */
  readonly video?: number;
  readonly sound: number;
}
const CHANNEL_RATE = 64_000;
/** The presets that encode pictures. */
export const PICTURE_PRESETS: ReadonlyMap<string, Preset> = new Map(
  Object.entries<Preset>(presets).map(([name, preset]) => [`${PREFIX}${name}`, preset]),
);
export const PRESETS: readonly string[] = [...PICTURE_PRESETS.keys(), SOUND_ONLY, PASSTHROUGH];

const MOVIES: readonly string[] = [FileType.QuickTime, FileType.Mpeg4, FileType.AppleVideo];
/** The file types that a preset can write. */
export function presetFileTypes(preset: string): readonly string[] {
  if (preset === SOUND_ONLY) return [FileType.AppleAudio];
  return preset === PASSTHROUGH ? [...MOVIES, FileType.AppleAudio] : MOVIES;
}
export const soundRate = (preset: string, channels: number): number =>
  (PICTURE_PRESETS.get(preset)?.sound ?? CHANNEL_RATE) * channels;

const even = (value: number): number => Math.max(EVEN, Math.round(value / EVEN) * EVEN);
/** How a preset encodes pictures of a size, which it never makes larger. */
export function presetPictures(preset: string, size: Size, frameRate: number): PictureSettings {
  const { bounds, video } = PICTURE_PRESETS.get(preset) ?? {},
    { long = Infinity, short = Infinity } = bounds ?? {},
    scale = Math.min(
      1,
      long / Math.max(size.width, size.height),
      short / Math.min(size.width, size.height),
    );
  return pictureSettings(
    { width: even(size.width * scale), height: even(size.height * scale) },
    { frameRate: frameRate || undefined, bitRate: video, profile: "High", scaling: "fill" },
  );
}
