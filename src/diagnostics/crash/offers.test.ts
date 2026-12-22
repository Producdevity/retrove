import { describe, expect, it } from "vite-plus/test";
import { crashIssue } from "./issue";
import { CrashOffers } from "./offers";
import { memoryStorage, sampleReport, type Sample } from "./sample-session";

const key = (sample: Sample = {}): string =>
  crashIssue(sampleReport({ end: "failed", ...sample }))?.key ?? "";
const MANY = 150;

describe("whether to ask", () => {
  it("asks by default", () => {
    expect(new CrashOffers(memoryStorage()).wants(key())).toBe(true);
  });
  it("does not ask twice about the same crash, also after a reload", () => {
    const storage = memoryStorage(),
      offers = new CrashOffers(storage);
    offers.handled(key({ message: "Guest CPU fault at 0x1000: Invalid read" }));
    const again = key({ message: "Guest CPU fault at 0x2ff8: Invalid read" });
    expect(offers.wants(again)).toBe(false);
    expect(new CrashOffers(storage).wants(again)).toBe(false);
  });
  it.each<[string, Sample]>([
    ["another crash", { message: "Out of memory" }],
    ["another version of the game", { metadata: { bundleId: "com.example.other" } }],
    ["a newer Retrove", { metadata: { build: "retrove-def5678" } }],
  ])("still asks about %s", (_, sample) => {
    const offers = new CrashOffers(memoryStorage());
    offers.handled(key());
    expect(offers.wants(key(sample))).toBe(true);
  });
  it("stops for every game once turned off, until it is turned on again", () => {
    const storage = memoryStorage();
    new CrashOffers(storage).enable(false);
    const later = new CrashOffers(storage);
    expect(later.enabled).toBe(false);
    expect(later.wants(key())).toBe(false);
    later.enable(true);
    expect(new CrashOffers(storage).wants(key())).toBe(true);
  });
  it("remembers a bounded number of crashes, newest first", () => {
    const storage = memoryStorage(),
      offers = new CrashOffers(storage);
    for (let index = 0; index < MANY; index++) offers.handled(`crash ${index}`);
    const later = new CrashOffers(storage);
    expect(later.wants("crash 0")).toBe(true);
    expect(later.wants(`crash ${MANY - 1}`)).toBe(false);
  });
  it("works until the page closes when the browser refuses storage", () => {
    const refuse = (): never => {
      throw new DOMException("denied", "SecurityError");
    };
    const offers = new CrashOffers({ getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(offers.wants("a")).toBe(true);
    offers.handled("a");
    expect(offers.wants("a")).toBe(false);
    offers.enable(false);
    expect(offers.wants("b")).toBe(false);
  });
});
