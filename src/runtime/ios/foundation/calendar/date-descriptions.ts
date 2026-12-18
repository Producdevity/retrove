import type { FoundationHost } from "../../objc/host";
import { languageTag } from "./symbols";
import { MILLISECONDS_PER_SECOND } from "./zone";
import type { TimeZone } from "./zone";

const DATE_CLASS = "NSDate";
const UTC_SUFFIX = " +0000";
const SECONDS_END = 19;

interface Descriptions {
  unixSeconds: (date: number) => number;
  defaultZone: () => TimeZone;
  localeIdentifier: (locale: number) => string;
}

/** NSDate's description is the UTC time; with a locale it is that locale's full date and time. */
export function installDateDescriptions(host: FoundationHost, services: Descriptions): void {
  const iso = (date: number): string =>
    new Date(services.unixSeconds(date) * MILLISECONDS_PER_SECOND)
      .toISOString()
      .slice(0, SECONDS_END)
      .replace("T", " ") + UTC_SUFFIX;
  host.method(DATE_CLASS, false, "description", (self) => host.string(iso(self)));
  host.method(DATE_CLASS, false, "descriptionWithLocale:", (self, args) => {
    if (!args(0)) return host.string(iso(self));
    const formatter = new Intl.DateTimeFormat(languageTag(services.localeIdentifier(args(0))), {
      dateStyle: "full",
      timeStyle: "full",
      timeZone: services.defaultZone().name,
    });
    return host.string(
      formatter.format(new Date(services.unixSeconds(self) * MILLISECONDS_PER_SECOND)),
    );
  });
}
