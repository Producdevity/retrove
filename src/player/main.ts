import "../ui/appearance.css";
import "./player.css";
import { MOTION_ACCESS_REQUESTED, requestMotionAccess } from "../runtime/ios/uikit/motion/access";
import { initializeAppearance } from "../ui/appearance";
import "../runtime/ios/uikit/alerts/dialog.css";
import { openIPA } from "../runtime/ios/package/ipa";
import { Platform, type ApplicationId } from "../domain/application";
import { errorMessage } from "../domain/validation";
import { SavesInUse } from "../runtime/storage/saves-in-use";
import { browserLibrary } from "../library/browser";
import { DownloadError } from "../pwa/kept-files";
import { action, element } from "../ui/dom";
import { GlassIntensity } from "../ui/glass/intensity";
import { onUserActivation } from "./activation";
import { BootSequence } from "./boot/sequence";
import { PlayerDisplay } from "./display";
import { SessionReport } from "./report";
import { CrashOffers } from "../diagnostics/crash/offers";
import { CrashPrompt } from "../diagnostics/crash/prompt";
import { GameFailure, isCrash } from "./failure";
import { connectOrientation } from "./orientation";
import { preparedVideos } from "../runtime/ios/media/prepared-videos";
import { appProfile } from "../runtime/ios/profiles/app-manifest";
import { isLandscape } from "../runtime/ios/uikit/screen";

import { PlayerSession } from "./session";
import { DebugOverlay } from "./overlay/debug-overlay";

initializeAppearance();
// Taps count from the moment the page opens, long before the first movie.
preparedVideos(document);
// Sets how solid the controls look; the only WebGL context here is the game's own.
new GlassIntensity();
const LOADER_AREAS = new Set(["ipa", "guest"]);
const status = element("status", HTMLHeadingElement);
const detail = element("detail", HTMLParagraphElement);
const tapHint = element("tap-hint", HTMLParagraphElement);
const loading = element("loading", HTMLDivElement);
const tile = loading.querySelector("canvas");
const steps = loading.querySelector(".boot-steps");
if (!tile || !(steps instanceof HTMLElement)) throw new Error("Missing loading interface.");
const boot = new BootSequence(tile, steps, status, detail);
const retry = element("retry", HTMLButtonElement);
retry.addEventListener("click", () => location.reload());
let motionPending = false;
window.addEventListener(MOTION_ACCESS_REQUESTED, () => {
  motionPending = true;
});
const overlay = new DebugOverlay({
  panel: element("debug-overlay", HTMLDivElement),
  text: element("overlay-text", HTMLDivElement),
  graph: element("overlay-graph", HTMLCanvasElement),
  button: element("debug-toggle", HTMLButtonElement),
  shown: element("overlay-shown", HTMLInputElement),
  choices: element("overlay-items", HTMLFieldSetElement),
});
const HINT = "Open the report for details or return to the library.";
const offers = new CrashOffers();
const crashPrompt = new CrashPrompt(offers);
let session: PlayerSession | undefined;
let appName = "The app";
let imageVisible = false;
let audioResumeNeeded = false;
let movieResumeNeeded = false;
const updateMedia = (): void => {
  tapHint.hidden = !movieResumeNeeded;
};
onUserActivation(
  window,
  () => {
    const tasks: Promise<unknown>[] = [];
    if (motionPending) {
      motionPending = false;
      tasks.push(requestMotionAccess());
    }
    if (session && (audioResumeNeeded || movieResumeNeeded)) tasks.push(session.resumeMedia());
    return tasks;
  },
  (error) => report.diagnostic("warn", "activation", errorMessage(error)),
);
const fail = (error: unknown): void => {
  boot.stop();
  boot.restore();
  document.body.classList.remove("playing");
  document.body.classList.add("failed");
  const crashed = isCrash(error);
  status.textContent = crashed ? `${appName} crashed` : errorMessage(error);
  retry.hidden = !(error instanceof DownloadError || error instanceof SavesInUse);
  if (retry.hidden) detail.textContent = crashed ? `${errorMessage(error)}\n${HINT}` : HINT;
  else detail.textContent = "The app did not start. Its saves are unchanged.";
};
const showClosed = (): void => {
  boot.stop();
  document.body.classList.add("finished");
  status.textContent = "App closed";
  detail.textContent = "";
};
/** The session is over and its report complete, so a crash can be offered as an issue. */
const ended = (error: unknown): void => {
  // The page went away, which also stops the writes of a game that closes.
  if (session?.closed) return showClosed();
  fail(error);
  if (!isCrash(error) || !crashPrompt.offer(report.issue())) return;
  detail.textContent = errorMessage(error);
};
const showImage = (): void => {
  if (imageVisible) return;
  imageVisible = true;
  void boot
    .finish(display.host, loading)
    .catch(() => undefined)
    .then(() => {
      if (!document.body.classList.contains("failed")) document.body.classList.add("playing");
    });
};
const report = new SessionReport(
  (state) => {
    if (state.fault) {
      if (!session?.closed) fail(new GameFailure(state.fault));
    } else if (state.frames > 0) showImage();
  },
  (level, area, message, details) => {
    overlay.record({ level, area, message });
    if (level !== "info" || !LOADER_AREAS.has(area) || imageVisible) return;
    if (!boot.signal(area, message, details)) detail.textContent = message;
  },
  offers,
);
const display = new PlayerDisplay(
  (error) => {
    const lost = new GameFailure(error.message);
    session?.abort(lost);
    fail(lost);
  },
  showImage,
  report.diagnostic,
);
const { library } = browserLibrary(fail);
function isIosId(value: string | null): value is ApplicationId {
  return (
    value !== null &&
    value.startsWith(`${Platform.IOS}:`) &&
    value.length > Platform.IOS.length + 1 &&
    !value.includes("\0")
  );
}
async function prepare(): Promise<void> {
  const id = new URL(location.href).searchParams.get("app");
  if (!isIosId(id)) throw new Error("No app selected. Open an app from the library.");
  const app = await library.get(id);
  if (!app) throw new Error("This app is no longer in the library.");
  element("title", HTMLSpanElement).textContent = app.name;
  boot.setIcon(app.icon);
  status.textContent = `Opening ${app.name}`;
  document.title = `${app.name} - Retrove`;
  appName = app.name;
  report.start(app);
  const archive = await openIPA(await library.open(app), report.diagnostic);
  connectOrientation(id, isLandscape(appProfile(archive).orientation));
  display.configure(archive);
  session = new PlayerSession(library, app, archive, display, report, {
    audio: (needed) => {
      audioResumeNeeded = needed;
      updateMedia();
    },
    movie: (needed) => {
      movieResumeNeeded = needed;
      updateMedia();
    },
  });
  await session.start();
  showClosed();
}
element("back", HTMLAnchorElement).addEventListener("click", (event) => {
  event.preventDefault();
  void (async () => {
    await session?.stop();
    report.store();
    // Replacing keeps the player out of history, so iOS has no page to swipe back or forward to.
    location.replace("/");
  })().catch((error) => {
    fail(error);
    report.show();
  });
});
window.addEventListener("pagehide", () => {
  session?.abort();
  // Without this a closed tab would look like one that died.
  report.finish("stopped", "App closed");
});
const LEAVE_CONFIRM_MS = 3000;
const back = element("back", HTMLAnchorElement),
  backLabel = back.querySelector(".control-label");
let leaveArmed = 0;
back.addEventListener("click", (event) => {
  if (leaveArmed) return;
  event.preventDefault();
  back.classList.add("armed");
  if (backLabel) backLabel.textContent = "Tap again to close";
  leaveArmed = window.setTimeout(() => {
    leaveArmed = 0;
    back.classList.remove("armed");
    if (backLabel) backLabel.textContent = "Library";
  }, LEAVE_CONFIRM_MS);
});
const toolbarToggle = element("show-toolbar", HTMLButtonElement);
element("fullscreen", HTMLButtonElement).addEventListener(
  "click",
  action(async () => {
    document.body.classList.add("immersive");
    toolbarToggle.hidden = false;
    if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
  }, fail),
);
toolbarToggle.addEventListener("click", () => {
  document.body.classList.remove("immersive");
  toolbarToggle.hidden = true;
});
const stage = element("stage", HTMLElement);
for (const name of ["gesturestart", "gesturechange", "gestureend", "touchmove", "contextmenu"])
  stage.addEventListener(
    name,
    (event) => {
      if (!document.body.classList.contains("failed")) event.preventDefault();
    },
    { passive: false },
  );
void prepare().catch(ended);
