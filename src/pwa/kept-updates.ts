import { KEPT_CACHE } from "./kept-files";
import { SHELL_CACHE_PREFIX } from "./update-protocol";

/**
 * The kept files of a build: each file's own name, and the addresses of its current version and
 * of the scripts that it needs with it.
 */
export type KeptAddresses = Readonly<Record<string, readonly string[]>>;

/** Whether `path` is some version of the file `name`: builds put a hash before the extension. */
function isVersionOf(path: string, name: string): boolean {
  const dot = name.lastIndexOf(".");
  return path.startsWith(`/assets/${name.slice(0, dot)}-`) && path.endsWith(name.slice(dot));
}
async function paths(cacheName: string): Promise<string[]> {
  const requests = await (await caches.open(cacheName)).keys();
  return requests.map(({ url }) => new URL(url).pathname);
}

/** Fetches this build's version of every file this device has kept, so its uses stay offline. */
export async function refreshKept(files: KeptAddresses, signal?: AbortSignal): Promise<void> {
  const names = await caches.keys(),
    kept = names.includes(KEPT_CACHE) ? await paths(KEPT_CACHE) : [];
  // Builds before this one had some of these files in the shell.
  const shells = names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX));
  const known = [...kept, ...(await Promise.all(shells.map(paths))).flat()];
  const wanted = Object.entries(files)
    .filter(([name]) => known.some((entry) => isVersionOf(entry, name)))
    .flatMap(([, addresses]) => addresses);
  await Promise.all(
    [...new Set(wanted)].map(async (path) => {
      if (kept.includes(path)) return;
      const response = await fetch(path, { cache: "no-cache", ...(signal ? { signal } : {}) });
      if (!response.ok) throw new Error(`Could not update ${path} (${response.status}).`);
      await (await caches.open(KEPT_CACHE)).put(path, response);
    }),
  );
}

/** A module this device kept, or downloaded and kept now. Other kept files keep themselves. */
export async function keptModule(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(KEPT_CACHE);
  const kept = await cache.match(path);
  if (kept) return kept;
  const response = await fetch(request);
  // A full disk only costs the offline copy.
  if (response.ok) await cache.put(path, response.clone()).catch(() => undefined);
  return response;
}

/** Removes kept versions that this build does not use, if `unused` agrees once they are known. */
export async function discardKept(
  files: KeptAddresses,
  unused: () => Promise<boolean> = async () => true,
): Promise<void> {
  if (!(await caches.has(KEPT_CACHE))) return;
  const current = new Set(Object.values(files).flat()),
    old = (await paths(KEPT_CACHE)).filter((path) => !current.has(path));
  if (!old.length || !(await unused())) return;
  const cache = await caches.open(KEPT_CACHE);
  for (const path of old) await cache.delete(path);
}
