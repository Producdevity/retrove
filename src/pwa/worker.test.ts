import { afterEach, expect, test, vi } from "vite-plus/test";
import { FakeCaches } from "./fake-caches";
import { KEPT_CACHE } from "./kept-files";
class Lifetime extends Event {
  readonly pending: Promise<unknown>[] = [];
  waitUntil(promise: Promise<unknown>): void {
    this.pending.push(promise);
  }
}
class FetchRequest extends Lifetime {
  response: Promise<Response> | undefined;
  constructor(readonly request: Request) {
    super("fetch");
  }
  respondWith(response: Promise<Response>): void {
    this.response = response;
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
const OLD = "retrove.shell:old-build",
  CURRENT = "retrove.shell:test-build";
const MODULE = "/assets/framework-maps-new.js";
const KEPT = {
  "libcxx-armv7.bin": ["/assets/libcxx-armv7-new.bin"],
  "framework-maps.js": [MODULE],
};
async function worker(failInstall = false) {
  const handlers = new Map<string, (event: Event) => void>();
  const network = vi.fn<typeof fetch>().mockRejectedValue(new Error("Offline"));
  const storage = new FakeCaches(async (path) => {
    if (failInstall) throw new Error("Storage full");
    return new Response(path);
  });
  for (const name of [OLD, CURRENT, "unrelated-app"]) await storage.open(name);
  vi.stubGlobal("__RETROVE_ASSETS__", ["/index.html", "/player.html", "/runtime/cpu.mjs"]);
  vi.stubGlobal("__RETROVE_KEPT__", KEPT);
  vi.stubGlobal("__RETROVE_VERSION__", "test-build");
  vi.stubGlobal("location", { origin: "https://retrove.test" });
  vi.stubGlobal("addEventListener", (name: string, handler: (event: Event) => void) =>
    handlers.set(name, handler),
  );
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("clients", { matchAll: async () => [], claim: async () => {} });
  vi.stubGlobal("skipWaiting", async () => {});
  vi.stubGlobal("caches", storage);
  await import("./worker");
  const run = async (name: "install" | "activate"): Promise<void> => {
    const event = new Lifetime(name);
    handlers.get(name)?.(event);
    await Promise.all(event.pending);
  };
  return { handlers, storage, network, run };
}
test("serves cached library and player shells offline without caching user archives", async () => {
  const state = await worker();
  await state.run("install");
  const library = new FetchRequest(new Request("https://retrove.test/"));
  state.handlers.get("fetch")?.(library);
  expect(await (await library.response)?.text()).toBe("/index.html");
  const player = new FetchRequest(
    new Request("https://retrove.test/player.html?app=ios%3Aexample"),
  );
  state.handlers.get("fetch")?.(player);
  expect(await (await player.response)?.text()).toBe("/player.html");
  const archive = new FetchRequest(new Request("https://retrove.test/user.ipa"));
  state.handlers.get("fetch")?.(archive);
  expect(archive.response).toBeUndefined();
  expect(state.network).not.toHaveBeenCalled();
});
test("activation removes only older Retrove shell caches", async () => {
  const state = await worker();
  await state.run("activate");
  expect(await state.storage.keys()).toEqual([CURRENT, "unrelated-app"]);
});
test("a failed install discards its incomplete cache and preserves the prior version", async () => {
  const state = await worker(true);
  await expect(state.run("install")).rejects.toThrow("Storage full");
  expect(await state.storage.keys()).toEqual([OLD, "unrelated-app"]);
});
test("cached shells and scripts carry isolation headers even when stored without them", async () => {
  const state = await worker();
  await state.run("install");
  await (await state.storage.open(OLD)).put("/assets/old.js", new Response("script"));
  const navigation = new Request("https://retrove.test/");
  Object.defineProperty(navigation, "mode", { value: "navigate" });
  const requests = [
    navigation,
    new Request("https://retrove.test/runtime/cpu.mjs"),
    new Request("https://retrove.test/assets/old.js"),
  ];
  for (const request of requests) {
    const event = new FetchRequest(request);
    state.handlers.get("fetch")?.(event);
    const response = await event.response;
    expect(response?.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(response?.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
  }
});
test("installing updates the files this device kept, and fails when it cannot", async () => {
  const state = await worker(),
    kept = await state.storage.open(KEPT_CACHE);
  await kept.put("/assets/libcxx-armv7-old.bin", new Response("old"));
  await expect(state.run("install")).rejects.toThrow("Offline");
  expect(state.storage.stores.has(CURRENT)).toBe(false);
  expect(state.storage.paths(KEPT_CACHE)).toEqual(["/assets/libcxx-armv7-old.bin"]);
  state.network.mockResolvedValue(new Response("new"));
  await state.run("install");
  await state.run("activate");
  expect(state.storage.paths(KEPT_CACHE)).toEqual(KEPT["libcxx-armv7.bin"]);
});
test("activation still completes offline when a kept file has no new version yet", async () => {
  const state = await worker(),
    kept = await state.storage.open(KEPT_CACHE);
  await kept.put("/assets/libcxx-armv7-old.bin", new Response("old"));
  await state.run("activate");
  expect(await state.storage.keys()).toEqual([CURRENT, "unrelated-app", KEPT_CACHE]);
});
test("a module few apps use is downloaded once and then served offline", async () => {
  const state = await worker();
  const ask = async (): Promise<Response | undefined> => {
    const event = new FetchRequest(new Request(`https://retrove.test${MODULE}`));
    state.handlers.get("fetch")?.(event);
    return event.response;
  };
  await expect(ask()).rejects.toThrow("Offline");
  state.network.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect((await ask())?.status).toBe(404);
  state.network.mockResolvedValueOnce(new Response("module"));
  expect(await (await ask())?.text()).toBe("module");
  expect(await (await ask())?.text()).toBe("module");
  expect(state.storage.paths(KEPT_CACHE)).toEqual([MODULE]);
});
