import type { Container } from "../../../audio/files/audio-file-inspect";
import type { MovieKind } from "../container/writing/movie-file";

export const FileType = {
  QuickTime: "com.apple.quicktime-movie",
  Mpeg4: "public.mpeg-4",
  AppleVideo: "com.apple.m4v-video",
  AppleAudio: "com.apple.m4a-audio",
  Phone: "public.3gpp",
  CoreAudio: "com.apple.coreaudio-format",
  Wave: "com.microsoft.waveform-audio",
  Aiff: "public.aiff-audio",
  Aifc: "public.aifc-audio",
  SunAudio: "public.au-audio",
  Adaptive: "org.3gpp.adaptive-multi-rate-audio",
} as const;

/** What a file of a type can hold. */
export type FileKind = {
  readonly mime: string;
  readonly extension: string;
  readonly video: boolean;
  /** Whether sound may be uncompressed. */
  readonly pcm: boolean;
} & (
  | { readonly movie: MovieKind; readonly container?: undefined }
  | { readonly container: Container; readonly movie?: undefined }
);

const movie = (
  kind: MovieKind,
  mime: string,
  extension: string,
  options: { readonly video?: boolean; readonly pcm?: boolean } = {},
): FileKind => ({ movie: kind, mime, extension, video: true, pcm: false, ...options });
const sound = (container: Container, mime: string, extension: string): FileKind => ({
  container,
  mime,
  extension,
  video: false,
  pcm: true,
});

/** The files that can be written, by their uniform type identifier. */
export const FILE_KINDS: ReadonlyMap<string, FileKind> = new Map([
  [FileType.QuickTime, movie("movie", "video/quicktime", "mov", { pcm: true })],
  [FileType.Mpeg4, movie("mpeg4", "video/mp4", "mp4")],
  [FileType.AppleVideo, movie("mpeg4", "video/mp4", "m4v")],
  [FileType.Phone, movie("phone", "video/3gpp", "3gp")],
  [FileType.AppleAudio, movie("audio", "audio/mp4", "m4a", { video: false })],
  [FileType.CoreAudio, sound("caff", "audio/x-caf", "caf")],
  [FileType.Wave, sound("WAVE", "audio/wav", "wav")],
  [FileType.Aiff, sound("AIFF", "audio/aiff", "aif")],
  [FileType.Aifc, sound("AIFC", "audio/aiff", "aifc")],
]);
const KNOWN: readonly string[] = Object.values(FileType);
export const isFileType = (type: string): boolean => KNOWN.includes(type);
