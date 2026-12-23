import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { installCalendarScreens } from "./calendar-screens";
import { installCalendarValues } from "./calendar-values";
import { SystemPages } from "./page";
import { installPreview } from "./preview";
import { installReadingList } from "./reading-list";
import { installRecurrence } from "./recurrence";

/** Calendar items' values, and the calendar and preview screens apps show. */
export function install(framework: FrameworkHost): FrameworkExports {
  const { service: host } = framework;
  const pages = new SystemPages(framework);
  installCalendarValues(host);
  installRecurrence(host);
  installCalendarScreens(host, pages);
  installPreview(host, pages);
  installReadingList(host);
  return {
    functions: {
      _EventKitUIBundle: () =>
        host.send(host.classNamed("NSBundle"), "bundleForClass:", [
          host.classNamed("EKEventViewController"),
        ]),
    },
    strings: new Map(selfNamed("EKEventStoreChangedNotification")),
  };
}
