import type { MediaHost } from "../../media/objects/media-host";
import levels from "../writing/h264-levels.json";
import { readSettings } from "./dictionary";
import { PictureKey } from "./keys";

const H264 = "avc1";
const MACROBLOCK = 16;
const DEFAULT_RATE = 30;
const DEFAULT_KEY_SECONDS = 2;
const HEXADECIMAL = 16;
const LEVEL_DIGITS = 2;
/** Bits for each pixel of a second, about what the cameras of these devices record. */
const Quality = { Small: 4.05, Large: 10.1, SmallPixels: 307_200 } as const;
/** The profiles and their constraints, as they start an avc1 codec string; the plainest is last. */
const PROFILES: Readonly<Record<string, string>> = {
  High: "6400",
  Main: "4d40",
  Baseline: "42e0",
};
const DEFAULT_PROFILE = "Main";

/** How a picture of another shape is put into the frame. */
export type Scaling = "fill" | "contain" | "cover";
const SCALINGS: Readonly<Record<string, Scaling>> = {
  AVVideoScalingModeResize: "fill",
  AVVideoScalingModeResizeAspect: "contain",
  AVVideoScalingModeFit: "contain",
  AVVideoScalingModeResizeAspectFill: "cover",
};

export interface PictureSettings {
  readonly width: number;
  readonly height: number;
  readonly bitRate: number;
  /** Frames in a second, as the encoder should expect them. */
  readonly frameRate: number;
  /** The most frames and seconds from one key frame to the next. */
  readonly keyFrames: number;
  readonly keySeconds: number;
  /** H.264 codec strings to try, the wanted one first. */
  readonly codecs: readonly string[];
  readonly scaling: Scaling;
}

/** The lowest H.264 level that fits pictures of this size and rate. */
function levelFor(width: number, height: number, rate: number): number {
  const blocks = Math.ceil(width / MACROBLOCK) * Math.ceil(height / MACROBLOCK);
  return (
    levels.find((level) => blocks <= level.blocks && blocks * rate <= level.rate) ??
    levels.at(-1) ?? { level: 0 }
  ).level;
}

/** What an app may leave out. */
type PictureWishes = {
  readonly [Key in "bitRate" | "frameRate" | "keyFrames" | "keySeconds" | "scaling"]?:
    | PictureSettings[Key]
    | undefined;
} & { readonly profile?: string | undefined };

/** Settings for pictures of a size; undefined parts get what suits it. */
export function pictureSettings(
  { width, height }: Pick<PictureSettings, "width" | "height">,
  wanted: PictureWishes = {},
): PictureSettings {
  const frameRate = wanted.frameRate ?? DEFAULT_RATE,
    pixels = width * height,
    level = levelFor(width, height, frameRate).toString(HEXADECIMAL).padStart(LEVEL_DIGITS, "0"),
    first = PROFILES[wanted.profile ?? DEFAULT_PROFILE],
    profiles = new Set([first, ...Object.values(PROFILES)]);
  return {
    width,
    height,
    bitRate:
      wanted.bitRate ??
      Math.round(pixels * (pixels < Quality.SmallPixels ? Quality.Small : Quality.Large)),
    frameRate,
    keyFrames: wanted.keyFrames ?? Infinity,
    keySeconds: wanted.keySeconds ?? DEFAULT_KEY_SECONDS,
    codecs: [...profiles].map((profile) => `${H264}.${profile}${level}`),
    scaling: wanted.scaling ?? "cover",
  };
}

/** Why settings are refused, by the key that is wrong or missing. */
export interface BadSettings {
  readonly key: string;
}
/** Settings for encoded video; undefined for a codec that no browser encodes. */
export function readPictureSettings(
  host: MediaHost,
  dictionary: number,
): PictureSettings | BadSettings | undefined {
  const settings = readSettings(host, dictionary),
    codec = settings.text(PictureKey.Codec),
    [width, height] = [settings.number(PictureKey.Width), settings.number(PictureKey.Height)];
  if (codec === undefined) return { key: PictureKey.Codec };
  if (!width || width < 0) return { key: PictureKey.Width };
  if (!height || height < 0) return { key: PictureKey.Height };
  if (codec !== H264) return undefined;
  const compression = readSettings(host, settings.object(PictureKey.Compression)),
    positive = (key: string) => {
      const value = compression.number(key);
      return value && value > 0 ? value : undefined;
    };
  return pictureSettings(
    { width: Math.round(width), height: Math.round(height) },
    {
      bitRate: positive(PictureKey.BitRate),
      frameRate: positive(PictureKey.FrameRate),
      keyFrames: positive(PictureKey.KeyInterval),
      keySeconds: positive(PictureKey.KeyDuration),
      profile: compression.text(PictureKey.Profile)?.split("_")[1],
      scaling: SCALINGS[settings.text(PictureKey.Scaling) ?? ""],
    },
  );
}
