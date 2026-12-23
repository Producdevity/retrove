export interface VideoArchive {
  readonly entries?: ReadonlyMap<string, unknown>;
  assetBlob?(path: string): Promise<Blob>;
  stream(path: string): Promise<ReadableStream<Uint8Array>>;
}

const MIME_MP4 = "video/mp4";
/** The types of media files by extension; anything else is taken for an MPEG-4 movie. */
const MIME_TYPES: Readonly<Record<string, string>> = {
  mov: "video/quicktime",
  qt: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  caf: "audio/x-caf",
};

/** The archive entry a file URL path names. */
export function bundlePath(urlPath: string): string {
  return urlPath.replace(/^\/+/, "");
}

export function videoMime(path: string): string {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIME_TYPES[extension] ?? MIME_MP4;
}

/** A bundled video as a blob the browser can decode. */
export async function readVideoBlob(archive: VideoArchive, path: string): Promise<Blob> {
  const asset = archive.assetBlob
    ? await archive.assetBlob(path)
    : await new Response(await archive.stream(path)).blob();
  return asset.slice(0, asset.size, videoMime(path));
}
