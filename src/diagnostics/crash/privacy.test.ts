import { describe, expect, it } from "vite-plus/test";
import { crashIssue } from "./issue";
import { scrub } from "./privacy";
import { sampleReport } from "./sample-session";

const PRIVATE: readonly (readonly [string, string, string])[] = [
  ["a Mac home folder", "open /Users/yassine/Games/x.ipa", "yassine"],
  ["a Linux home folder", "at /home/ada/app/main.js:3:1", "ada"],
  ["a Windows home folder", String.raw`C:\Users\Ada Lovelace\game`, "Lovelace"],
  ["a saved file", "missing /var/mobile/Documents/ada-save.plist", "ada-save"],
  ["an email address", "login ada.l+games@mail.example.org failed", "ada.l"],
  ["an encoded email address", "GET /u/ada%40example.org", "ada"],
  ["a query string", "GET https://ads.example.com/v1?udid=77ab&lat=52.3", "77ab"],
  ["a fragment", "https://example.com/cb#access=q9w8", "q9w8"],
  ["a login in an address", "https://ada:hunter2@example.com/feed", "hunter2"],
  ["a bearer token", "Authorization: Bearer abc.DEF-123456", "DEF-123456"],
  ["a signed token", "got eyJhbGciOi.eyJzdWIiOi.c2lnbmF0", "c2lnbmF0"],
  ["a named secret", '"sessionId": "k3-91x"', "k3-91x"],
  ["a secret in a sentence", "password is swordfish", "swordfish"],
  ["a device id", "vendor 6F9619FF-8B86-D011-B42D-00CF4FC964FF", "6F9619FF"],
  ["a network address", "connect 192.168.1.24:8080", "192.168.1.24"],
  ["a device name", "peer Ada’s iPhone joined", "Ada"],
  ["a device name in Dutch", "peer iPad van Ada joined", "Ada"],
  ["a full user agent", "Mozilla/5.0 (Linux; Android 14; SM-S918B) Chrome/126", "SM-S918B"],
];
const USEFUL = [
  "Guest CPU fault at 0x80000000: Invalid instruction fetch (unmapped) [_absent]",
  "-[UIApplication setToken:forUser:completionHandler:]",
  "Last method: applicationDidFinishLaunchingWithOptions:",
  "_OBJC_CLASS_$_AVAudioSessionRouteDescriptionNotification",
  "at runGuest (https://retrove.emuready.workers.dev/assets/player-Bx12.js:10:4211)",
  "/System/Library/Frameworks/UIKit.framework/UIKit",
  "Payload/Birds.app/levels/pack1.lua",
];

const LONG = 60_000;
const BLINK_MS = 500;

describe("cleaning a log", () => {
  it.each(PRIVATE)("removes %s", (_, text, secret) => {
    expect(scrub(text)).not.toContain(secret);
  });
  it.each(USEFUL)("keeps %s", (text) => {
    expect(scrub(text)).toBe(text);
  });
  it("keeps where in a script an error happened, without the query", () => {
    expect(scrub("at x (https://example.com/a.js?v=secret:10:42)")).toBe(
      "at x (https://example.com/a.js:10:42)",
    );
  });
  it.each(["x", "a.b-", "x/", "1:", "é'"])("stays quick with an endless run of %s", (text) => {
    const started = performance.now();
    scrub(text.repeat(LONG / text.length));
    expect(performance.now() - started).toBeLessThan(BLINK_MS);
  });
  it("cleans every text of an issue", () => {
    const issue = crashIssue(
      sampleReport({
        end: "failed",
        message: "Could not open /Users/ada/save.dat",
        record: (recorder) => {
          recorder.event("debug", "network", "Request failed", {
            url: "https://api.example.com/login?user=ada&key=s3cr3t",
            deviceName: "Ada's iPhone",
          });
          recorder.snapshot({ lastSelector: "login:", owner: "ada@example.org" });
        },
      }),
    );
    const texts = [issue?.title, decodeURIComponent(issue?.link ?? ""), issue?.log].join("\n");
    expect(texts).toContain("Could not open");
    expect(texts).not.toMatch(/ada\b|s3cr3t|Mozilla/iu);
  });
});

describe("text the game printed", () => {
  const SPOKEN = "The butler did it";
  it("never goes along, but its number of lines does", () => {
    const issue = crashIssue(
      sampleReport({
        end: "failed",
        record: (recorder) => {
          recorder.event("debug", "guest-output", `Level 1\n${SPOKEN}`);
          recorder.event("debug", "guest-output", SPOKEN);
        },
      }),
    );
    expect(issue?.log).toContain("without 2 lines the game printed");
    expect(`${issue?.log} ${issue?.link}`).not.toMatch(/butler|Level 1/u);
  });
  it("stays out when an old report was cut in the middle of it", () => {
    const report = sampleReport({ end: "failed" }).replace(
      /^\+[\d.]+s ERROR/mu,
      (line) => `… 812 characters omitted …\n${SPOKEN}\n${line}`,
    );
    expect(report).toContain(SPOKEN);
    expect(crashIssue(report)?.log).not.toContain(SPOKEN);
  });
});
