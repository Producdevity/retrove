import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { FakeCaches } from "./fake-caches";
import { KEPT_CACHE } from "./kept-files";
import { discardKept, refreshKept } from "./kept-updates";

const NEW_BUILD = {
  "libcxx-armv7.bin": ["/assets/libcxx-armv7-new.bin"],
  "libstdcxx-armv7.bin": ["/assets/libstdcxx-armv7-new.bin"],
  "implemented-api.json": ["/assets/implemented-api-new.json"],
  "framework-maps.js": ["/assets/framework-maps-new.js", "/assets/framework-shapes-new.js"],
  "framework-walls.js": ["/assets/framework-walls-new.js", "/assets/framework-shapes-new.js"],
};
const network = vi.fn(async (path: string) => new Response(`contents of ${path}`));
let storage: FakeCaches;
beforeEach(() => {
  network.mockClear();
  storage = new FakeCaches(network);
  vi.stubGlobal("caches", storage);
  vi.stubGlobal("fetch", network);
});
afterEach(() => vi.unstubAllGlobals());
async function keep(cache: string, ...paths: string[]): Promise<void> {
  const files = await storage.open(cache);
  for (const path of paths) await files.put(path, new Response("old"));
}

test("an update downloads nothing for a visitor who kept no files", async () => {
  await keep("retrove.shell:old", "/index.html");
  await refreshKept(NEW_BUILD);
  await discardKept(NEW_BUILD);
  expect(network).not.toHaveBeenCalled();
  expect(await storage.keys()).toEqual(["retrove.shell:old"]);
});

test("an update fetches the new version of kept files alone, then drops the old one", async () => {
  await keep(KEPT_CACHE, "/assets/libcxx-armv7-old.bin");
  await refreshKept(NEW_BUILD);
  expect(network.mock.calls.map(([path]) => path)).toEqual(NEW_BUILD["libcxx-armv7.bin"]);
  // Until the update is applied the running version still needs its own file.
  expect(storage.paths(KEPT_CACHE)).toHaveLength(2);
  await discardKept(NEW_BUILD);
  expect(storage.paths(KEPT_CACHE)).toEqual(NEW_BUILD["libcxx-armv7.bin"]);
});

test("a file the update did not change is not downloaded again", async () => {
  await keep(KEPT_CACHE, ...NEW_BUILD["libstdcxx-armv7.bin"]);
  await refreshKept(NEW_BUILD);
  await discardKept(NEW_BUILD);
  expect(network).not.toHaveBeenCalled();
  expect(storage.paths(KEPT_CACHE)).toEqual(NEW_BUILD["libstdcxx-armv7.bin"]);
});

test("a file that earlier builds put in the shell counts as kept", async () => {
  await keep("retrove.shell:old", "/assets/implemented-api-old.json", "/assets/player-old.js");
  await refreshKept(NEW_BUILD);
  expect(storage.paths(KEPT_CACHE)).toEqual(NEW_BUILD["implemented-api.json"]);
});

test("a failed refresh rejects and keeps the version in use", async () => {
  await keep(KEPT_CACHE, "/assets/libcxx-armv7-old.bin");
  network.mockResolvedValueOnce(new Response("", { status: 500 }));
  await expect(refreshKept(NEW_BUILD)).rejects.toThrow(
    "Could not update /assets/libcxx-armv7-new.bin (500).",
  );
  expect(storage.paths(KEPT_CACHE)).toEqual(["/assets/libcxx-armv7-old.bin"]);
});

test("a script that a build splits off a kept one comes with it, once", async () => {
  await keep(KEPT_CACHE, "/assets/framework-maps-old.js", "/assets/framework-walls-old.js");
  await refreshKept(NEW_BUILD);
  await discardKept(NEW_BUILD);
  const scripts = ["maps", "shapes", "walls"].map((name) => `/assets/framework-${name}-new.js`);
  expect(storage.paths(KEPT_CACHE)).toEqual(scripts);
  expect(network).toHaveBeenCalledTimes(scripts.length);
});

test("a script that an interrupted download left out is fetched by the next update", async () => {
  await keep(KEPT_CACHE, "/assets/framework-maps-new.js");
  await refreshKept(NEW_BUILD);
  expect(storage.paths(KEPT_CACHE)).toEqual(NEW_BUILD["framework-maps.js"]);
});
