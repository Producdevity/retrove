import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { GLASS_KEY, GlassIntensity, GlassLevel } from "./intensity";
import { GlassLimit } from "./support";
import { glassHost } from "./test-host";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("how strong the glass is", () => {
  it("is balanced until the player chooses, also when the stored value makes no sense", () => {
    glassHost();
    expect(new GlassIntensity().level).toBe(GlassLevel.Balanced);
    glassHost({ [GLASS_KEY]: "9" });
    expect(new GlassIntensity().level).toBe(GlassLevel.Balanced);
  });
  it("applies a choice at once and remembers it", () => {
    const { dataset, storage } = glassHost(),
      changed = vi.fn(),
      intensity = new GlassIntensity();
    intensity.follow(changed);
    intensity.choose(GlassLevel.Clear);
    expect(dataset["glassLevel"]).toBe("4");
    expect(changed).toHaveBeenCalledOnce();
    expect(storage.get(GLASS_KEY)).toBe("4");
    expect(new GlassIntensity().level).toBe(GlassLevel.Clear);
  });
  it.each([
    ["a choice in another tab", "storage", { key: GLASS_KEY }],
    ["cleared storage", "storage", { key: null }],
    ["a return from the back-forward cache", "pageshow", { persisted: true }],
  ])("follows %s", (_, type, fields) => {
    const { dataset, storage, send } = glassHost();
    const intensity = new GlassIntensity();
    storage.set(GLASS_KEY, "0");
    send(type, fields);
    expect(intensity.level).toBe(GlassLevel.Frosted);
    expect(dataset["glassLevel"]).toBe("0");
  });
  it.each([
    ["prefers-reduced-transparency", GlassLimit.Transparency],
    ["prefers-reduced-motion", GlassLimit.Motion],
  ])("stays frosted under %s, and keeps the choice for later", (query, limit) => {
    const { prefer } = glassHost({ [GLASS_KEY]: "3" });
    const intensity = new GlassIntensity();
    prefer(query, true);
    expect([intensity.level, intensity.limit]).toEqual([GlassLevel.Frosted, limit]);
    prefer(query, false);
    expect([intensity.level, intensity.limit]).toEqual([GlassLevel.Light, undefined]);
  });
  it("applies a choice even when the browser cannot remember it", () => {
    glassHost();
    const intensity = new GlassIntensity();
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    expect(() => intensity.choose(GlassLevel.Soft)).toThrow("full");
    expect(intensity.level).toBe(GlassLevel.Soft);
  });
});
