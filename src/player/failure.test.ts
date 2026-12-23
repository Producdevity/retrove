import { describe, expect, it } from "vite-plus/test";
import { DownloadError } from "../pwa/kept-files";
import { UnsupportedExecutable } from "../runtime/ios/macho/format";
import { SavesInUse } from "../runtime/storage/saves-in-use";
import { gameFailure, GameFailure, isCrash } from "./failure";

const CRASHES = [
  "Guest CPU fault at 0x80000000: Invalid instruction fetch (unmapped)",
  "Uncaught exception NSRangeException: index 3 beyond bounds",
  "The app called abort()",
  "Out of memory",
];
const OUTSIDE: readonly (readonly [string, Error])[] = [
  ["an encrypted app", new UnsupportedExecutable("This app is encrypted.")],
  ["a full disk", new DOMException("The quota has been exceeded.", "QuotaExceededError")],
  ["a lost connection", new DOMException("A network error occurred.", "NetworkError")],
  ["the player leaving", new DOMException("App closed", "AbortError")],
  ["a failed download in Chrome", new TypeError("Failed to fetch")],
  ["a failed download in Safari", new TypeError("Load failed")],
  [
    "a part of Retrove that did not load",
    new TypeError("Failed to fetch dynamically imported module: https://example.com/a.js"),
  ],
  ["a download with its own error", new DownloadError("Could not download the C++ library.")],
  ["saves that another window keeps", new SavesInUse()],
  ["a browser without WebGL", new Error("WebGL is unavailable")],
];

describe("which failures ask for a report", () => {
  it.each(CRASHES)("asks for: %s", (message) => {
    const failure = gameFailure(new Error(message));
    expect(isCrash(failure)).toBe(true);
    expect(failure).toHaveProperty("message", message);
  });
  it.each(OUTSIDE)("does not ask for %s", (_, error) => {
    expect(gameFailure(error)).toBe(error);
    expect(isCrash(error)).toBe(false);
    expect(isCrash(gameFailure(new Error("Could not start", { cause: error })))).toBe(false);
    expect(isCrash(new GameFailure(error.message, { cause: error }))).toBe(false);
  });
  it("does not ask when the game never got to run", () => {
    expect(isCrash(new Error("App not found."))).toBe(false);
  });
  it("copes with errors that lead to themselves", () => {
    const error = new Error("loop");
    error.cause = error;
    expect(isCrash(gameFailure(error))).toBe(true);
  });
});
