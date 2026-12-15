import type { InstalledApplication } from "../../../domain/application";
import { libraryJournal } from "../../../diagnostics/journal";
import { DiagnosticOperation } from "../../../diagnostics/operations";
import { percentage } from "../../../runtime/ios/coverage/report";
import type { Compatibility } from "../../../runtime/ios/coverage/compatibility";
import { action, element } from "../../../ui/dom";
import type { ApplicationLibrary } from "../../service";
import type { ApiExplorer } from "./explorer";
import { formatTally } from "./parts";

const DISABLED_KEY = "retrove.skip-new-app-check";
const NOTE =
  "Read from the game's code without running it. A game can work with APIs missing if it never reaches them, and can still fail with all of them present. Optional APIs are ones the game checks for before using.";

function checksNewApps(): boolean {
  try {
    return localStorage.getItem(DISABLED_KEY) === null;
  } catch {
    return true;
  }
}
function setChecksNewApps(enabled: boolean): void {
  if (enabled) localStorage.removeItem(DISABLED_KEY);
  else localStorage.setItem(DISABLED_KEY, "1");
}

export interface CompatibilityView {
  /** Opens the report for an installed app. */
  readonly show: (app: InstalledApplication) => Promise<void>;
  /** Offers the report for an app that was just added, unless turned off in Settings. */
  readonly added: (app: InstalledApplication) => Promise<void>;
}

/** How much of the iOS API an app uses is implemented. */
export function connectCompatibility(
  library: ApplicationLibrary,
  explorer: ApiExplorer,
  failure: (error: unknown) => void,
): CompatibilityView {
  const card = element("api-added", HTMLElement),
    title = element("api-added-title", HTMLElement),
    text = element("api-added-text", HTMLSpanElement),
    view = element("api-added-view", HTMLButtonElement),
    setting = element("api-check-new", HTMLInputElement);
  let latest: { app: InstalledApplication; report: Compatibility } | undefined;
  const scan = async (app: InstalledApplication): Promise<Compatibility> => {
    const { ipaCompatibility } = await import("../../../runtime/ios/coverage/catalog");
    return ipaCompatibility(await library.open(app));
  };
  const open = (app: InstalledApplication, report: Compatibility): void =>
    explorer.open({
      title: app.name,
      report,
      unit: "iOS APIs it uses are implemented",
      note: NOTE,
      unidentified: report.unidentified,
    });
  view.addEventListener("click", () => {
    if (latest) open(latest.app, latest.report);
  });
  element("api-added-close", HTMLButtonElement).addEventListener("click", () => {
    card.hidden = true;
  });
  setting.checked = checksNewApps();
  setting.addEventListener(
    "change",
    action(async () => {
      setChecksNewApps(setting.checked);
    }, failure),
  );
  return {
    show: async (app) => open(app, await scan(app)),
    added: async (app) => {
      card.hidden = true;
      if (!checksNewApps()) return;
      try {
        const report = await scan(app);
        latest = { app, report };
        title.textContent = `${app.name} added`;
        text.textContent = `${formatTally(report)} iOS APIs it uses are implemented`;
        card.style.setProperty("--progress", `${percentage(report)}%`);
        element("api-added-percent", HTMLSpanElement).textContent = `${percentage(report)}%`;
        card.hidden = false;
      } catch (error) {
        // The app is installed either way, so a failed check is only logged.
        libraryJournal.record(DiagnosticOperation.Interface, { check: "compatibility" }, error);
      }
    },
  };
}
