import { vi } from "vite-plus/test";

/** The few browser parts the glass setting touches, for tests without a page. */
export function glassHost(saved: Record<string, string> = {}) {
  const page = new EventTarget(),
    documentEvents = new EventTarget(),
    storage = new Map(Object.entries(saved)),
    dataset: Record<string, string> = {},
    queries = new Map<string, EventTarget & { matches: boolean }>();
  const host = {
    storage,
    dataset,
    webgl: 0,
    supported: true,
    prefer: (query: string, matches: boolean): void => {
      const list = matchMedia(`(${query}: reduce)`);
      Object.assign(list, { matches });
      list.dispatchEvent(new Event("change"));
    },
    send: (type: string, fields: object = {}): void => {
      page.dispatchEvent(Object.assign(new Event(type), fields));
    },
  };
  const matchMedia = (query: string): EventTarget & { matches: boolean } => {
    const known = queries.get(query) ?? Object.assign(new EventTarget(), { matches: false });
    queries.set(query, known);
    return known;
  };
  vi.stubGlobal("matchMedia", matchMedia);
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal("document", {
    documentElement: { dataset },
    visibilityState: "visible",
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    createElement: () => ({
      getContext: () => {
        host.webgl += 1;
        return host.supported ? { getExtension: () => null } : null;
      },
    }),
  });
  return host;
}
