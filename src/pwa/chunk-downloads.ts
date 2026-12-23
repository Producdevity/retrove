import { DownloadError, isKeptScript, keptCache } from "./kept-files";

const downloads = new Map<string, Promise<void>>();

function started(): ReadonlySet<string> {
  if (typeof document === "undefined") return new Set();
  const scripts = [...document.querySelectorAll("script[src]")].map((script) =>
    script instanceof HTMLScriptElement ? script.src : "",
  );
  const links = [...document.querySelectorAll('link[rel="modulepreload"]')].map((link) =>
    link instanceof HTMLLinkElement ? link.href : "",
  );
  return new Set([...scripts, ...links]);
}

async function answer(address: string): Promise<Response> {
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  return response;
}
/** The service worker keeps what passes through it, which nothing does on a first visit. */
const passesWorker = (): boolean =>
  "serviceWorker" in navigator && navigator.serviceWorker.controller !== null;

async function download(address: string): Promise<void> {
  const response = await answer(address),
    path = keptPath(address);
  if (path && !passesWorker()) {
    const cache = await keptCache();
    // A full disk only costs the offline copy.
    await cache?.put(path, response.clone()).catch(() => undefined);
  }
  await response.arrayBuffer();
}
/** The path of a script that is kept on first use; all others are part of the app shell. */
function keptPath(address: string): string | undefined {
  const { pathname } = new URL(address, import.meta.url);
  return isKeptScript(pathname) ? pathname : undefined;
}

async function keep(cache: Cache, path: string): Promise<void> {
  if (await cache.match(path)) return;
  try {
    await cache.put(path, await answer(path));
  } catch (cause) {
    throw new DownloadError(
      `Could not keep ${path} for playing offline. Check your connection and free space, then try again.`,
      { cause },
    );
  }
}
/** Puts scripts where the service worker finds them, also while it does not control this page yet. */
export async function keepChunks(addresses: readonly string[]): Promise<void> {
  const paths = new Set(addresses.flatMap((address) => keptPath(address) ?? [])),
    cache = await keptCache();
  if (cache) await Promise.all([...paths].map((path) => keep(cache, path)));
}

let running = true;
/** Whether chunks are to be run once they are here. */
export const runsChunks = (): boolean => running;
/** Keeps the chunks that `load` imports for a later page, and runs none of them on this one. */
export async function keepOnly(load: () => Promise<unknown>): Promise<void> {
  running = false;
  let kept: Promise<unknown>;
  try {
    kept = load();
  } finally {
    running = true;
  }
  await kept;
}

/**
 * Brings the scripts of a chunk into the browser's cache before they are imported. Safari remembers
 * a script that could not be imported until the page is reloaded, but tries a download again.
 */
export async function downloadChunks(addresses: readonly string[]): Promise<void> {
  const known = started();
  await Promise.all(
    addresses
      .filter((address) => address.endsWith(".js") && !known.has(address))
      .map((address) => {
        const running =
          downloads.get(address) ??
          download(address).catch((error: unknown) => {
            downloads.delete(address);
            throw error;
          });
        downloads.set(address, running);
        return running;
      }),
  );
}
