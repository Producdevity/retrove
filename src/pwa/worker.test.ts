import { afterEach, expect, test, vi } from "vite-plus/test";
import { FakeCaches } from "./fake-caches";
import { KEPT_CACHE } from "./kept-files";
import { UpdateMessage } from "./update-protocol";
class Lifetime extends Event {
  readonly pending: Promise<unknown>[] = [];
  waitUntil(promise: Promise<unknown>): void {
    this.pending.push(promise);
  }
}
class PageMessage extends Lifetime {
  readonly ports: readonly MessagePort[] = [];
  constructor(
    readonly data: unknown,
    readonly source: unknown,
  ) {
    super("message");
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
const PAGE = "/assets/library-new.js";
interface OpenWindow {
  readonly id: string;
  readonly url: string;
}
const library: OpenWindow = { id: "library", url: "https://retrove.test/" },
  player: OpenWindow = { id: "player", url: "https://retrove.test/player.html?app=ios%3Aa" };
async function worker(failInstall = false) {
  const handlers = new Map<string, (event: Event) => void>(),
    registration: Record<"installing" | "waiting", object | null> = {
      installing: null,
      waiting: null,
    };
  let windows: readonly OpenWindow[] = [];
  const network = vi.fn<typeof fetch>().mockRejectedValue(new Error("Offline"));
  const storage = new FakeCaches(async (path) => {
    if (failInstall) throw new Error("Storage full");
    return new Response(path);
  });
  for (const name of [OLD, CURRENT, "unrelated-app"]) await storage.open(name);
  vi.stubGlobal("__RETROVE_ASSETS__", ["/index.html", "/player.html", "/runtime/cpu.mjs", PAGE]);
  vi.stubGlobal("__RETROVE_KEPT__", KEPT);
  vi.stubGlobal("__RETROVE_VERSION__", "test-build");
  vi.stubGlobal("location", { origin: "https://retrove.test" });
  vi.stubGlobal("addEventListener", (name: string, handler: (event: Event) => void) => {
    const earlier = handlers.get(name);
    handlers.set(name, (event) => {
      earlier?.(event);
      handler(event);
    });
  });
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("clients", { matchAll: async () => windows, claim: async () => {} });
  vi.stubGlobal("registration", registration);
  vi.stubGlobal("skipWaiting", async () => {});
  vi.stubGlobal("caches", storage);
  await import("./worker");
  const run = async (name: "install" | "activate"): Promise<void> => {
    const event = new Lifetime(name);
    handlers.get(name)?.(event);
    await Promise.all(event.pending);
  };
  /** A library page starts with the script `script` while `open` are the windows. */
  const started = async (open: readonly OpenWindow[], script = PAGE): Promise<void> => {
    windows = open;
    const event = new PageMessage({ type: UpdateMessage.Started, script }, library);
    handlers.get("message")?.(event);
    await Promise.all(event.pending);
  };
  const ask = async (path: string): Promise<string | undefined> => {
    const event = new FetchRequest(new Request(`https://retrove.test${path}`));
    handlers.get("fetch")?.(event);
    return (await event.response)?.text();
  };
  return { handlers, storage, network, registration, run, started, ask };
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
test("a page of this version that is alone removes only older Retrove shell caches", async () => {
  const state = await worker();
  await state.run("activate");
  await state.started([library]);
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
  expect(state.storage.paths(KEPT_CACHE)).toHaveLength(2);
  await state.started([library]);
  expect(state.storage.paths(KEPT_CACHE)).toEqual(KEPT["libcxx-armv7.bin"]);
});
test("activation still completes offline when a kept file has no new version yet", async () => {
  const state = await worker(),
    kept = await state.storage.open(KEPT_CACHE);
  await kept.put("/assets/libcxx-armv7-old.bin", new Response("old"));
  await state.run("activate");
  // The old file still tells what this device needs.
  await state.started([library]);
  expect(await state.storage.keys()).toEqual([OLD, CURRENT, "unrelated-app", KEPT_CACHE]);
  expect(state.storage.paths(KEPT_CACHE)).toEqual(["/assets/libcxx-armv7-old.bin"]);
  state.network.mockResolvedValue(new Response("new"));
  await state.started([library]);
  expect(await state.storage.keys()).toEqual([CURRENT, "unrelated-app", KEPT_CACHE]);
  expect(state.storage.paths(KEPT_CACHE)).toEqual(KEPT["libcxx-armv7.bin"]);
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

const OLD_FILES = ["/assets/library-old.js", "/assets/framework-maps-old.js"] as const;
/** A device on which the version before this one has a page and has kept a framework. */
async function updated() {
  const state = await worker();
  await (await state.storage.open(OLD)).put(OLD_FILES[0], new Response("old page"));
  await (await state.storage.open(KEPT_CACHE)).put(OLD_FILES[1], new Response("old maps"));
  state.network.mockResolvedValueOnce(new Response("new maps"));
  await state.run("install");
  await state.run("activate");
  state.network.mockRejectedValue(new Error("Offline"));
  const old = async () => [await state.ask(OLD_FILES[0]), await state.ask(OLD_FILES[1])];
  return { ...state, old };
}

test("a page that no worker lists yet still gets the files of its version", async () => {
  const { old, started, storage } = await updated();
  expect(await old()).toEqual(["old page", "old maps"]);
  // The page of the old version has started: it is alone, but not of this version.
  await started([library], OLD_FILES[0]);
  expect(await old()).toEqual(["old page", "old maps"]);
  await started([library]);
  expect(await storage.keys()).toEqual([CURRENT, "unrelated-app", KEPT_CACHE]);
  expect(storage.paths(KEPT_CACHE)).toEqual([MODULE]);
});

test("a game in another window keeps its files until it is closed", async () => {
  const { old, started } = await updated();
  await started([library, player]);
  expect(await old()).toEqual(["old page", "old maps"]);
  // The page that asked is gone, and only the game is left.
  await started([player]);
  expect(await old()).toEqual(["old page", "old maps"]);
  await started([library]);
  await expect(old()).rejects.toThrow("Offline");
});

test("the files of a later version that is being installed stay", async () => {
  const { registration, started, storage } = await updated();
  await storage.open("retrove.shell:later");
  for (const state of ["installing", "waiting"] as const) {
    registration[state] = {};
    await started([library]);
    expect(await storage.keys()).toContain("retrove.shell:later");
    expect(storage.paths(KEPT_CACHE)).toHaveLength(2);
    registration[state] = null;
  }
  await started([library]);
  expect(await storage.keys()).not.toContain("retrove.shell:later");
});

test("versions do not pile up over several updates, and a clean-up that failed is repeated", async () => {
  const { started, storage, run } = await updated();
  // No page of the version between them ever started.
  await storage.open("retrove.shell:older");
  await run("activate");
  const remove = vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("Interrupted"));
  await started([library]);
  expect(await storage.keys()).toEqual(expect.arrayContaining([OLD, "retrove.shell:older"]));
  await started([library]);
  expect(await storage.keys()).toEqual([CURRENT, "unrelated-app", KEPT_CACHE]);
  expect(remove).toHaveBeenCalledTimes(3);
});
