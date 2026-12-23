import { isRecord } from "../domain/validation";
import { installWorkerUpdates } from "./worker-update";
import { SHELL_CACHE_PREFIX, UpdateMessage } from "./update-protocol";
declare const clients: {
  matchAll(options: {
    type: "window";
    includeUncontrolled: boolean;
  }): Promise<readonly { id: string; url: string }[]>;
  claim(): Promise<void>;
};
declare const registration: { readonly installing: unknown; readonly waiting: unknown };
declare function skipWaiting(): Promise<void>;
import { isKeptScript, KEPT_CACHE } from "./kept-files";
import { discardKept, keptModule, refreshKept, type KeptAddresses } from "./kept-updates";
import { withIsolation } from "./isolation";
import { navigationResponse, shellDocument } from "./navigation";
declare const __RETROVE_ASSETS__: readonly string[];
declare const __RETROVE_KEPT__: KeptAddresses;
declare const __RETROVE_VERSION__: string;
/** An update already waited for these files while installing, so a second try stays short. */
const LATE_REFRESH_MS = 5_000;
const keptFiles = __RETROVE_KEPT__;
const CACHE_PREFIX = SHELL_CACHE_PREFIX;
const cacheName = CACHE_PREFIX + __RETROVE_VERSION__;
const assets = new Set(__RETROVE_ASSETS__);
const keptModules = new Set(Object.values(keptFiles).flat().filter(isKeptScript));
interface LifetimeEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface RequestEvent extends LifetimeEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
function isLifetimeEvent(event: Event): event is LifetimeEvent {
  return "waitUntil" in event && typeof event.waitUntil === "function";
}
function isRequestEvent(event: Event): event is RequestEvent {
  return (
    isLifetimeEvent(event) &&
    "request" in event &&
    event.request instanceof Request &&
    "respondWith" in event &&
    typeof event.respondWith === "function"
  );
}
async function install(): Promise<void> {
  const cache = await caches.open(cacheName);
  try {
    await cache.addAll([...assets]);
    await refreshKept(keptFiles);
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}
const openWindows = () => clients.matchAll({ type: "window", includeUncontrolled: true });
const isShell = (name: string): boolean => name.startsWith(CACHE_PREFIX);
/**
 * Removes nothing of the version before this one: a page of it that is still loading needs its
 * files, and Safari does not list such a page among the windows.
 */
async function activate(): Promise<void> {
  // The version before this one can have kept a file since this one was installed.
  await refreshKept(keptFiles, AbortSignal.timeout(LATE_REFRESH_MS)).catch(() => undefined);
  await clients.claim();
}
/**
 * Removes what only earlier versions use, once `page` of this version runs and is the only window.
 * Whatever stops this, the next page that starts does it.
 */
async function discardOld(page: string): Promise<void> {
  // The old files also tell which new ones this device needs.
  await refreshKept(keptFiles);
  const old = (await caches.keys()).filter((name) => isShell(name) && name !== cacheName);
  // A later version that is being installed has its files here too.
  const unused = async (): Promise<boolean> =>
    (await openWindows()).every(({ id }) => id === page) &&
    !registration.installing &&
    !registration.waiting;
  await discardKept(keptFiles, unused);
  if (old.length && (await unused())) for (const name of old) await caches.delete(name);
}
/** The window that says it has started with a script of this version. */
function startedPage(event: Event): string | undefined {
  if (!("data" in event) || !isRecord(event.data) || event.data.type !== UpdateMessage.Started)
    return undefined;
  const source = "source" in event && isRecord(event.source) ? event.source : {},
    { script } = event.data;
  return typeof script === "string" && assets.has(script) && typeof source.id === "string"
    ? source.id
    : undefined;
}
async function respond(request: Request, pathname: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(pathname);
  if (!cached) return fetch(request);
  return withIsolation(request.mode === "navigate" ? navigationResponse(cached) : cached);
}
globalThis.addEventListener("install", (event) => {
  if (isLifetimeEvent(event)) event.waitUntil(install());
});
globalThis.addEventListener("activate", (event) => {
  if (isLifetimeEvent(event)) event.waitUntil(activate());
});
globalThis.addEventListener("fetch", (event) => {
  if (!isRequestEvent(event) || event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  const pathname = shellDocument(url.pathname);
  if (assets.has(pathname)) event.respondWith(respond(event.request, pathname));
  else if (keptModules.has(pathname))
    event.respondWith(keptModule(event.request, pathname).then(withIsolation));
  else if (pathname.startsWith("/assets/") || pathname.startsWith("/runtime/"))
    event.respondWith(
      (async () => {
        for (const name of await caches.keys())
          if (isShell(name) || name === KEPT_CACHE) {
            const response = await (await caches.open(name)).match(pathname);
            if (response) return withIsolation(response);
          }
        return fetch(event.request);
      })(),
    );
});

globalThis.addEventListener("message", (event) => {
  const page = startedPage(event);
  if (page && isLifetimeEvent(event)) event.waitUntil(discardOld(page).catch(() => undefined));
});
installWorkerUpdates({ windows: openWindows, skipWaiting: () => skipWaiting() }, (handler) =>
  globalThis.addEventListener("message", handler),
);
