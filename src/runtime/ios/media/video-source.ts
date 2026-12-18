export interface VideoArchive {
  readonly entries?: ReadonlyMap<string, unknown>;
  assetBlob?(path: string): Promise<Blob>;
  stream(path: string): Promise<ReadableStream<Uint8Array>>;
}

const QUICKTIME = /\.mov$/i;
const MIME_QUICKTIME = "video/quicktime";
const MIME_MP4 = "video/mp4";

/** The archive entry a file URL path names. */
export function bundlePath(urlPath: string): string {
  return urlPath.replace(/^\/+/, "");
}

export function videoMime(path: string): string {
  return QUICKTIME.test(path) ? MIME_QUICKTIME : MIME_MP4;
}

/** A bundled video as a blob the browser can decode. */
export async function readVideoBlob(archive: VideoArchive, path: string): Promise<Blob> {
  const asset = archive.assetBlob
    ? await archive.assetBlob(path)
    : await new Response(await archive.stream(path)).blob();
  return asset.slice(0, asset.size, videoMime(path));
}
