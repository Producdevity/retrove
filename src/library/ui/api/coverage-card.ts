import { IOSPlatform } from "../../../runtime/ios/platform";
import type { ApiReport, Tally } from "../../../runtime/ios/coverage/report";
import { DownloadError } from "../../../pwa/kept-files";
import { action, element, node } from "../../../ui/dom";
import type { ApiExplorer } from "./explorer";
import { formatCount, formatTally, meter } from "./parts";

const NOTE =
  "Counts the public iOS API up to this version, read from Apple's SDK. Implemented means Retrove provides it, not that it behaves exactly like iOS. No game uses all of it.";

function groups(report: ApiReport): Map<string, Tally> {
  const totals = new Map<string, Tally>();
  for (const { group, implemented, total } of report.frameworks) {
    const sum = totals.get(group) ?? { implemented: 0, total: 0 };
    totals.set(group, {
      implemented: sum.implemented + implemented,
      total: sum.total + total,
    });
  }
  return totals;
}

/** The overview in Settings. Returns what to run when Settings is shown. */
export function connectCoverageCard(
  explorer: ApiExplorer,
  failure: (error: unknown) => void,
): () => Promise<void> {
  const summary = element("api-coverage-summary", HTMLParagraphElement),
    list = element("api-coverage-groups", HTMLUListElement),
    browse = element("api-browse", HTMLButtonElement);
  let report: ApiReport | undefined;
  const load = async (): Promise<ApiReport> => {
    const { iosCoverage } = await import("../../../runtime/ios/coverage/catalog");
    return (report ??= await iosCoverage());
  };
  browse.addEventListener(
    "click",
    action(async () => {
      explorer.open({
        title: `iOS ${IOSPlatform.Version} API`,
        report: await load(),
        unit: "implemented",
        note: NOTE,
      });
    }, failure),
  );
  return async () => {
    if (report) return;
    let loaded: ApiReport;
    try {
      loaded = await load();
    } catch (error) {
      if (!(error instanceof DownloadError)) throw error;
      summary.textContent = error.message;
      return;
    }
    summary.replaceChildren(
      node("strong", "", formatCount(loaded.implemented)),
      ` of ${formatCount(loaded.total)} public iOS ${IOSPlatform.Version} APIs implemented`,
    );
    list.replaceChildren(
      ...[...groups(loaded)].map(([name, tally]) => {
        const item = node("li");
        item.append(
          node("span", "", name),
          node("span", "value", formatTally(tally)),
          meter(tally),
        );
        return item;
      }),
    );
  };
}
