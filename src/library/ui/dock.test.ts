import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { GLASS_KEY, GlassIntensity, GlassLevel } from "../../ui/glass/intensity";
import { GlassLimit } from "../../ui/glass/support";
import { glassHost } from "../../ui/glass/test-host";
import { Dock } from "./dock";

const glass = vi.hoisted(() => ({
  mounted: [] as number[],
  live: 0,
  restyled: [] as number[],
  lose: [] as (() => void)[],
}));
vi.mock("./glass-dock", () => ({
  mountGlass: (_: unknown, level: number, lost: () => void) => {
    const layer = (): object => {
      glass.live += 1;
      return { destroy: () => (glass.live -= 1), wake: () => undefined };
    };
    glass.mounted.push(level);
    glass.lose.push(lost);
    return {
      dock: layer(),
      lens: layer(),
      stop: () => undefined,
      restyle: (next: number) => glass.restyled.push(next),
    };
  },
}));
const BOTH = 2;
const ATTEMPTS = 4;
class FakeElement {}
vi.stubGlobal("HTMLElement", FakeElement);
const controls = { sidebar: new HTMLElement(), nav: new HTMLElement() };
const loaded = (): Promise<void> => vi.dynamicImportSettled();

beforeEach(() => {
  Object.assign(glass, { mounted: [], live: 0, restyled: [], lose: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the WebGL contexts of the dock", () => {
  it("are never asked for at the frosted level, not even to look for support", async () => {
    const host = glassHost({ [GLASS_KEY]: "0" });
    new Dock(controls, new GlassIntensity());
    host.send("pageshow", { persisted: true });
    await loaded();
    expect([host.webgl, glass.mounted]).toEqual([0, []]);
  });
  it.each(["prefers-reduced-transparency", "prefers-reduced-motion"])(
    "are never asked for under %s",
    async (query) => {
      const host = glassHost();
      host.prefer(query, true);
      new Dock(controls, new GlassIntensity());
      await loaded();
      expect([host.webgl, glass.mounted]).toEqual([0, []]);
    },
  );
  it("are kept between glass levels, let go when it frosts, and come back", async () => {
    glassHost();
    const intensity = new GlassIntensity(),
      dock = new Dock(controls, intensity);
    await loaded();
    expect(glass.mounted).toEqual([GlassLevel.Balanced]);
    intensity.choose(GlassLevel.Clear);
    expect([glass.live, glass.restyled]).toEqual([BOTH, [GlassLevel.Clear]]);
    intensity.choose(GlassLevel.Frosted);
    expect([glass.live, dock.lens]).toEqual([0, undefined]);
    intensity.choose(GlassLevel.Soft);
    await loaded();
    expect([glass.live, glass.mounted.at(-1)]).toEqual([BOTH, GlassLevel.Soft]);
  });
  it("do not appear when the glass frosts while they still load", async () => {
    glassHost();
    const intensity = new GlassIntensity();
    new Dock(controls, intensity);
    intensity.choose(GlassLevel.Frosted);
    await loaded();
    expect(glass.mounted).toEqual([]);
  });
  it("leave the page frosted when the browser has none", async () => {
    const host = glassHost();
    host.supported = false;
    const intensity = new GlassIntensity();
    new Dock(controls, intensity);
    await loaded();
    expect([intensity.level, intensity.limit]).toEqual([GlassLevel.Frosted, GlassLimit.Browser]);
    expect([host.webgl, glass.mounted]).toEqual([1, []]);
  });
  it("are given up after the browser keeps taking them away", async () => {
    glassHost();
    const intensity = new GlassIntensity();
    new Dock(controls, intensity);
    await loaded();
    vi.useFakeTimers();
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      glass.lose.at(-1)?.();
      await vi.runAllTimersAsync();
      await loaded();
    }
    expect([intensity.limit, glass.live]).toEqual([GlassLimit.Browser, 0]);
    expect(glass.mounted).toHaveLength(ATTEMPTS);
  });
});
