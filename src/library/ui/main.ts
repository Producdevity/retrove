import { BUILD_ID } from "../../pwa/update-protocol";
import { reportStarted } from "../../pwa/updates";
import "../../ui/appearance.css";
import "./library.css";
import { initializeAppearance } from "../../ui/appearance";
import type { InstalledApplication } from "../../domain/application";
import { errorMessage } from "../../domain/validation";
import { connectActivity } from "../../diagnostics/activity";
import { CrashOffers } from "../../diagnostics/crash/offers";
import { libraryJournal } from "../../diagnostics/journal";
import { DiagnosticOperation, failedOperation, observed } from "../../diagnostics/operations";
import { element } from "../../ui/dom";
import { GlassIntensity } from "../../ui/glass/intensity";
import { browserLibrary } from "../browser";
import { connectCompatibility } from "./api/compatibility";
import { ApiExplorer } from "./api/explorer";
import { AppLibraries } from "./app-libraries";
import { appDetails } from "./details";
import { Dock } from "./dock";
import { Drawer } from "./drawer";
import { connectGlass } from "./glass-control";
import { connectCrashNotice } from "./crash-notice";
import { connectImport } from "./import";
import { connectInstall } from "./install";
import { connectNavigation, Page } from "./navigation";
import { connectSettings } from "./settings";
import { TabBar } from "./tab-bar";
import { connectUpdates } from "./updates";
import { checkDeviceReserve } from "../../runtime/memory/device-budget";
import { checkDeviceTouch } from "../../runtime/memory/touch-check";

initializeAppearance();
const glass = new GlassIntensity();
element("build-id", HTMLSpanElement).textContent = `Build ${BUILD_ID}`;
libraryJournal.record(DiagnosticOperation.Session, {
  build: String(import.meta.env.VITE_RETROVE_REVISION),
  browser: navigator.userAgent,
  secure: isSecureContext,
  standalone: matchMedia("(display-mode: standalone)").matches,
});
const error = element("error", HTMLParagraphElement);
const errorLogs = element("error-logs", HTMLButtonElement);
const failure = (cause: unknown): void => {
  libraryJournal.record(DiagnosticOperation.Interface, {}, cause);
  error.textContent = failedOperation(cause, DiagnosticOperation.FileStorage)
    ? "Retrove could not open its storage. Private browsing and in-app browsers can block storage. Open Retrove in a regular browser window."
    : errorMessage(cause);
  errorLogs.hidden = false;
  error.hidden = false;
};
const { library, recover, storage: management } = browserLibrary(failure);
const offers = new CrashOffers();
const settingsPage = element(Page.Settings, HTMLElement);
const launch = (app: InstalledApplication): void => {
  dock.release();
  // Replacing keeps no history entry, so a back swipe cannot close the running game.
  location.replace(`/player.html?app=${encodeURIComponent(app.id)}`);
};
connectGlass(glass, failure);
const explorer = new ApiExplorer();
const compatibility = connectCompatibility(library, explorer, failure);
const storage = connectSettings(failure, management, () => refresh(), explorer, offers);
const showStorage = (): void => void observed(DiagnosticOperation.Settings, storage).catch(failure);
const refresh = async (): Promise<void> => {
  await observed(DiagnosticOperation.Maintenance, recover).catch(failure);
  drawer.show(await observed(DiagnosticOperation.Refresh, () => library.list()));
  if (!settingsPage.hidden) await observed(DiagnosticOperation.Settings, storage);
};
const drawer = new Drawer(
  appDetails(library, management, launch, refresh, compatibility.show, failure),
  launch,
);

const sidebar = document.querySelector(".sidebar");
const nav = document.querySelector(".tab-bar");
const selection = document.querySelector(".tab-bar .selection");
if (
  !(sidebar instanceof HTMLElement) ||
  !(nav instanceof HTMLElement) ||
  !(selection instanceof HTMLElement)
)
  throw new Error("Missing navigation interface.");
const dock = new Dock({ sidebar, nav }, glass);
const navigate = connectNavigation(new TabBar(nav, selection, () => dock.lens), {
  [Page.Activity]: connectActivity(offers),
  [Page.Settings]: showStorage,
});
errorLogs.addEventListener("click", () => navigate(Page.Activity));
connectInstall(() => {
  navigate(Page.Settings);
  element("install-card", HTMLDivElement).scrollIntoView({ block: "center" });
}, failure);
const libraries = new AppLibraries({
  build: BUILD_ID,
  marker: () => localStorage,
  keep: async (app) => {
    const { keepLibraries } = await import("../../runtime/ios/coverage/catalog");
    await keepLibraries(await library.open(app));
  },
  failed: (app, cause) =>
    libraryJournal.record(DiagnosticOperation.Offline, { app: app.id }, cause),
});
const added = async (app: InstalledApplication): Promise<void> => {
  await Promise.all([libraries.added(app), compatibility.added(app)]);
};
connectImport(library, refresh, added, failure, (milliseconds) => dock.wake(milliseconds));
void refresh()
  .then(() => (import.meta.env.PROD ? libraries.updated(() => library.list()) : undefined))
  .catch(failure);
void connectCrashNotice(offers).catch(failure);

connectUpdates((cause) => libraryJournal.record(DiagnosticOperation.Offline, {}, cause));
reportStarted(import.meta.url);
/**
 * Measured once from the library, never during a game: the checks briefly reserve gigabytes and
 * fill up to two, and iOS may reload the library once when the fill reaches its limit.
 */
const DEVICE_CHECK_DELAY_MS = 3000;
setTimeout(() => void checkDeviceReserve().then(() => checkDeviceTouch()), DEVICE_CHECK_DELAY_MS);
