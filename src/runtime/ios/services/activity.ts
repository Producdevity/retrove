import type { ServiceHost } from "./host";

const CLASS = "UIActivity";
/** UIActivityCategoryAction. */
const CATEGORY_ACTION = 0;

/**
 * The base of an app's own share target. It offers nothing until the subclass overrides these,
 * and the share sheet never lists one, since it has no way to be shown.
 */
export function installActivity(host: ServiceHost): void {
  host.hostClass(CLASS, "NSObject");
  host.method(CLASS, true, "activityCategory", () => CATEGORY_ACTION);
  for (const selector of [
    "activityType",
    "activityTitle",
    "activityImage",
    "activityViewController",
  ])
    host.method(CLASS, false, selector, () => 0);
  host.method(CLASS, false, "canPerformWithActivityItems:", () => 0);
  for (const selector of ["prepareWithActivityItems:", "performActivity", "activityDidFinish:"])
    host.method(CLASS, false, selector, () => undefined);
}
