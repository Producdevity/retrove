import { afterEach, expect, test, vi } from "vite-plus/test";
import { downloadChunks, keepChunks, keepOnly, runsChunks } from "./chunk-downloads";
import { FakeCaches } from "./fake-caches";
import { DownloadError, KEPT_CACHE } from "./kept-files";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const MAPS = "/assets/framework-maps-1.js",
  SHAPES = "/assets/framework-shapes-1.js",
  SHELL = "/assets/player-1.js";
/** A page of the built site, which the service worker controls or, on a first visit, does not yet. */
function page(controlled: boolean) {
  const network = vi.fn(async (path: string) => new Response(path)),
    storage = new FakeCaches(network);
  vi.stubEnv("PROD", true);
  vi.stubGlobal("caches", storage);
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("navigator", { serviceWorker: { controller: controlled ? {} : null } });
  return { network, storage, kept: () => storage.paths(KEPT_CACHE) };
}

test("a page that no worker controls keeps the scripts of frameworks itself", async () => {
  const { network, kept, storage } = page(false);
  // What the page has already loaded for itself is not kept by that alone.
  await downloadChunks([SHELL]);
  await keepChunks([MAPS, SHAPES, SHELL, "/assets/player-1.css"]);
  expect(kept()).toEqual([MAPS, SHAPES]);
  expect(storage.text(KEPT_CACHE, MAPS)).toBe(MAPS);
  network.mockClear();
  await keepChunks([MAPS, SHAPES]);
  expect(network).not.toHaveBeenCalled();
});

test("a script that could not be kept is a failed download, and is tried again", async () => {
  const { network, kept } = page(false);
  network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(keepChunks([MAPS])).rejects.toBeInstanceOf(DownloadError);
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(keepChunks([MAPS])).rejects.toBeInstanceOf(DownloadError);
  expect(kept()).toEqual([]);
  await keepChunks([MAPS]);
  expect(kept()).toEqual([MAPS]);
});

test("a framework that a game loads is kept by the page only when no worker does", async () => {
  const first = page(false);
  await downloadChunks(["/assets/framework-first-1.js"]);
  expect(first.kept()).toEqual(["/assets/framework-first-1.js"]);
  const later = page(true);
  await downloadChunks(["/assets/framework-later-1.js"]);
  expect(later.kept()).toEqual([]);
});

test("without cache storage nothing waits and nothing fails", async () => {
  const { network } = page(false);
  vi.stubGlobal("caches", { open: () => Promise.reject(new DOMException("", "SecurityError")) });
  await keepChunks([MAPS]);
  expect(network).not.toHaveBeenCalled();
});

test("scripts are downloaded once, and again after a failure", async () => {
  const asked: string[] = [];
  let online = false;
  vi.stubGlobal("fetch", async (address: string) => {
    asked.push(address);
    if (!online && address === "/b.js") throw new TypeError("offline");
    return new Response(address === "/gone.js" ? null : "", {
      status: address === "/gone.js" ? 404 : 200,
    });
  });
  await expect(downloadChunks(["/a.js", "/b.js", "/a.css"])).rejects.toThrow("offline");
  online = true;
  await downloadChunks(["/a.js", "/b.js"]);
  await downloadChunks(["/a.js", "/b.js"]);
  expect(asked).toEqual(["/a.js", "/b.js", "/b.js"]);
  await expect(downloadChunks(["/gone.js"])).rejects.toThrow("404");
});

test("chunks for another page are not run", async () => {
  const seen: boolean[] = [];
  const load = async () => void seen.push(runsChunks());
  await keepOnly(load);
  await load();
  expect(seen).toEqual([false, true]);
  const failing = () => {
    throw new Error("broken");
  };
  await expect(keepOnly(failing)).rejects.toThrow("broken");
  expect(runsChunks()).toBe(true);
});
