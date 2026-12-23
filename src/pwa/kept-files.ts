/**
 * Build files that only some visitors need. The service worker leaves them out of the app shell;
 * the first use downloads and keeps them, and an update fetches the new version of kept ones.
 */
export const KEPT_FILES: readonly string[] = [
  "cxxabi-armv7.bin",
  "libcxx-armv7.bin",
  "libstdcxx-armv7.bin",
  "libxml2-armv7.bin",
  "libbz2-armv7.bin",
  "implemented-api.json",
];
/** Starts the file names of scripts kept in the same way: the frameworks few apps use and what only those share. */
export const KEPT_SCRIPT = "framework-";
/** Whether a path of the site is such a script. */
export const isKeptScript = (path: string): boolean => path.startsWith(`/assets/${KEPT_SCRIPT}`);
export const KEPT_CACHE = "retrove.kept";
const NOT_FOUND = 404;

/** A file could not be downloaded; trying again later can work. */
export class DownloadError extends Error {
  override readonly name = "DownloadError";
}

/** Where kept files are, if this browser has room for them. */
export async function keptCache(): Promise<Cache | undefined> {
  // Development servers reuse a file's address for new contents.
  if (!import.meta.env.PROD) return undefined;
  try {
    return await caches.open(KEPT_CACHE);
  } catch {
    return undefined; // Without cache storage the file is downloaded each time.
  }
}
async function download(url: string, what: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  let status = 0;
  try {
    const response = await fetch(url, { cache: "no-cache", ...(signal ? { signal } : {}) });
    if (response.ok) return await response.arrayBuffer();
    status = response.status;
  } catch (cause) {
    signal?.throwIfAborted();
    throw new DownloadError(`Could not download ${what}. Check your connection, then try again.`, {
      cause,
    });
  }
  throw new DownloadError(
    status === NOT_FOUND
      ? `Could not download ${what}. Update Retrove, then try again.`
      : `Could not download ${what} (error ${status}). Try again later.`,
  );
}

/**
 * Reads one of the kept files, downloading it when this device does not have it. Only contents
 * that `read` accepts are kept, so a damaged or wrong download is fetched anew next time.
 */
export async function keptFile<T>(
  url: string,
  what: string,
  read: (contents: ArrayBuffer) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const cache = await keptCache(),
    kept = await cache?.match(url).catch(() => undefined);
  if (kept)
    try {
      return await read(await kept.arrayBuffer());
    } catch {
      await cache?.delete(url);
    }
  const contents = await download(url, what, signal);
  let value: T;
  try {
    value = await read(contents);
  } catch (cause) {
    throw new DownloadError(`The download of ${what} was damaged. Try again.`, { cause });
  }
  // A full disk only costs the offline copy.
  await cache?.put(url, new Response(contents)).catch(() => undefined);
  return value;
}
