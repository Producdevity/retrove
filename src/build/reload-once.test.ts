import { readFile } from "node:fs/promises";
import { createServer } from "vite-plus";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { reloadOnce, reloadsOnce } from "./reload-once";

class FakeScript extends EventTarget {
  constructor(readonly type = "module") {
    super();
  }
}
/** One tab: every `load` is a page whose module script arrives or not. */
function tab(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const reload = vi.fn(),
    notice = { textContent: "", hidden: true };
  vi.stubGlobal("HTMLScriptElement", FakeScript);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("location", { reload });
  const load = (outcome: "load" | "error", target: object = new FakeScript()): void => {
    const event = new Event(outcome);
    Object.defineProperty(event, "target", { value: target });
    const listeners = new Map<string, (event: Event) => void>();
    vi.stubGlobal("document", {
      addEventListener: (name: string, listener: (event: Event) => void) =>
        listeners.set(name, listener),
      querySelector: (selector: string) => (selector.includes("#error") ? notice : null),
      readyState: "interactive",
    });
    reloadOnce();
    listeners.get(outcome)?.(event);
  };
  return { load, reload, notice };
}
function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
afterEach(() => vi.unstubAllGlobals());

test("a page whose script is missing loads again once, and then says so", () => {
  const { load, reload, notice } = tab(memory());
  load("error");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(notice.hidden).toBe(true);
  load("error");
  expect(reload).toHaveBeenCalledTimes(1);
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toContain("could not load");
});

test("a page that starts may load again after a later update", () => {
  const { load, reload } = tab(memory());
  load("error");
  load("load");
  load("error");
  expect(reload).toHaveBeenCalledTimes(2);
});

test("nothing loads again without a place to remember it, or for other files", () => {
  const blocked = () => {
    throw new DOMException("", "SecurityError");
  };
  const { load, reload, notice } = tab({ getItem: blocked, setItem: blocked, removeItem: blocked });
  load("error", new FakeScript(""));
  load("error", {});
  expect(notice.hidden).toBe(true);
  load("error");
  expect(reload).not.toHaveBeenCalled();
  expect(notice.hidden).toBe(false);
});

test("the library does not say that it is empty before it has read what is stored", async () => {
  expect(await readFile("index.html", "utf8")).toMatch(/<div id="empty" class="empty" hidden>/u);
});

test("a server puts the script in the pages of the build and leaves others alone", async () => {
  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    plugins: [reloadsOnce()],
    build: { rolldownOptions: { input: { player: "player.html" } } },
    server: { middlewareMode: true, ws: false },
  });
  try {
    const page = (charset: string) =>
      `<!doctype html><head><meta charset="utf-8"${charset}></head>`;
    expect(await server.transformIndexHtml("/player.html", page(" /"))).toContain(
      "retrove.reloaded",
    );
    await expect(server.transformIndexHtml("/player.html", page(""))).rejects.toThrow("charset");
    for (const charset of ["", " /"])
      expect(
        await server.transformIndexHtml("/tests/bench/physics.html", page(charset)),
      ).not.toContain("retrove.reloaded");
  } finally {
    await server.close();
  }
});
