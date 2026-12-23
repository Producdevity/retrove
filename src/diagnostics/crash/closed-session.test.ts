import { describe, expect, it } from "vite-plus/test";
import { SESSION_LOCK_PREFIX } from "../../runtime/session-lock";
import { LAST_REPORT_KEY, type ReportStorage } from "../session-store";
import { closedSession } from "./closed-session";
import { memoryStorage, sampleReport, type Sample } from "./sample-session";
import { PageEvent, SESSION_AREA } from "./session-text";

const DAYS_2 = 172_800_000;
const locks = (...names: string[]) => ({
  query: () => Promise.resolve({ held: names.map((name) => ({ name })) }),
});
function left(sample: Sample = {}): ReportStorage {
  const storage = memoryStorage();
  storage.setItem(LAST_REPORT_KEY, sampleReport(sample));
  return storage;
}
const pages = (...events: string[]): Sample => ({
  record: (recorder) => {
    for (const event of events) recorder.event("info", SESSION_AREA, event);
  },
});

describe("a game whose page was closed by the browser", () => {
  it("is found on the next visit", async () => {
    const issue = await closedSession(left(), locks());
    expect(issue?.title).toBe("Crash: Angry Birds 1.4.0, the browser closed the page");
    expect(issue?.log).toContain("The browser closed the page while the app was running.");
  });
  it("counts when it had been away and was back on screen", async () => {
    const storage = left(pages(PageEvent.Hidden, PageEvent.Shown));
    expect(await closedSession(storage, locks())).toBeDefined();
  });
  it("does not count in the background, where browsers close pages to save memory", async () => {
    expect(await closedSession(left(pages(PageEvent.Hidden)), locks())).toBeUndefined();
  });
  it("does not count while it is still being played in another tab", async () => {
    const storage = left();
    expect(await closedSession(storage, locks(`${SESSION_LOCK_PREFIX}birds`))).toBeUndefined();
    expect(storage.getItem(LAST_REPORT_KEY)).toContain("State: running");
  });
  it.each<[string, Sample]>([
    ["the player left", { end: "stopped", message: "App closed" }],
    ["the game ended by itself", { end: "completed", message: "App exited" }],
    ["the crash was already on screen", { end: "failed" }],
    ["the report is from an older Retrove", { metadata: { system: undefined } }],
  ])("does not count when %s", async (_, sample) => {
    expect(await closedSession(left(sample), locks())).toBeUndefined();
  });
  it("does not count days later", async () => {
    expect(await closedSession(left(), locks(), Date.now() + DAYS_2)).toBeUndefined();
  });
});
