import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { FakeCaches } from "./fake-caches";
import { DownloadError, KEPT_CACHE, keptFile } from "./kept-files";

const URL_PATH = "/assets/library-1.bin";
const network = vi.fn<typeof fetch>();
const offline = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));
let storage: FakeCaches;
beforeEach(() => {
  storage = new FakeCaches(offline);
  network.mockReset().mockImplementation(async () => new Response("good"));
  vi.stubGlobal("caches", storage);
  vi.stubGlobal("fetch", network);
  vi.stubEnv("PROD", true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function read(contents: ArrayBuffer): Promise<string> {
  const text = new TextDecoder().decode(contents);
  if (text !== "good") throw new Error("bad contents");
  return text;
}
const load = (signal?: AbortSignal) => keptFile(URL_PATH, "the library", read, signal);

test("the first use downloads a file and later ones need no network", async () => {
  expect(await load()).toBe("good");
  network.mockImplementation(offline);
  expect(await load()).toBe("good");
  expect(network).toHaveBeenCalledTimes(1);
});

test("a failed download explains itself, leaves nothing behind and can be retried", async () => {
  network.mockImplementationOnce(offline);
  const failure = await load().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(DownloadError);
  expect(failure).toHaveProperty(
    "message",
    "Could not download the library. Check your connection, then try again.",
  );
  expect(storage.paths(KEPT_CACHE)).toEqual([]);
  expect(await load()).toBe("good");
});

test("a server error or a page in the file's place is not kept", async () => {
  network.mockImplementationOnce(async () => new Response("gone", { status: 404 }));
  await expect(load()).rejects.toThrow("Update Retrove, then try again.");
  network.mockImplementationOnce(async () => new Response("", { status: 503 }));
  await expect(load()).rejects.toThrow("(error 503)");
  network.mockImplementationOnce(async () => new Response("<html>Sign in</html>"));
  await expect(load()).rejects.toThrow("The download of the library was damaged.");
  expect(storage.paths(KEPT_CACHE)).toEqual([]);
  expect(await load()).toBe("good");
});

test("a damaged kept copy is replaced", async () => {
  await (await storage.open(KEPT_CACHE)).put(URL_PATH, new Response("broken"));
  expect(await load()).toBe("good");
  expect(storage.text(KEPT_CACHE, URL_PATH)).toBe("good");
});

test("without cache storage every use downloads", async () => {
  vi.stubGlobal("caches", { open: () => Promise.reject(new DOMException("", "SecurityError")) });
  expect([await load(), await load()]).toEqual(["good", "good"]);
  expect(network).toHaveBeenCalledTimes(2);
});

test("closing the app during a download is not a download error", async () => {
  const controller = new AbortController(),
    reason = new DOMException("App closed", "AbortError");
  network.mockImplementation(async () => {
    controller.abort(reason);
    throw reason;
  });
  await expect(load(controller.signal)).rejects.toBe(reason);
});
