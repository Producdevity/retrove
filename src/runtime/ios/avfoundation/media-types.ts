/** The container types iOS names as audiovisual, by MIME type and uniform type identifier. */
export const MEDIA_TYPES: readonly { readonly mime: string; readonly uti: string }[] = [
  { mime: "video/quicktime", uti: "com.apple.quicktime-movie" },
  { mime: "video/mp4", uti: "public.mpeg-4" },
  { mime: "video/x-m4v", uti: "com.apple.m4v-video" },
  { mime: "video/3gpp", uti: "public.3gpp" },
  { mime: "video/3gpp2", uti: "public.3gpp2" },
  { mime: "audio/mpeg", uti: "public.mp3" },
  { mime: "audio/x-m4a", uti: "com.apple.m4a-audio" },
  { mime: "audio/aac", uti: "public.aac-audio" },
  { mime: "audio/x-aiff", uti: "public.aiff-audio" },
  { mime: "audio/x-wav", uti: "com.microsoft.waveform-audio" },
  { mime: "audio/x-caf", uti: "com.apple.coreaudio-format" },
  { mime: "audio/ac3", uti: "public.ac3-audio" },
  { mime: "audio/amr", uti: "org.3gpp.adaptive-multi-rate-audio" },
];
