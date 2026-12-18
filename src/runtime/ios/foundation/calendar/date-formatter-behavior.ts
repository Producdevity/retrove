import { Argument } from "../../objc/host";
import type { DateFormatterHost } from "./date-formatter";
import type { FormatterState } from "./date-formatter-state";
import { formatPattern } from "./date-pattern-format";
import { patternForStyles } from "./date-patterns";

const CLASS = "NSDateFormatter";
/** NSDateFormatterBehavior10_4, the only behavior iOS supports. */
export const BEHAVIOR_10_4 = 1040;

export function installBehavior(
  host: DateFormatterHost,
  get: (self: number) => FormatterState,
  defaults: { behavior: number },
): void {
  host.method(CLASS, false, "formatterBehavior", (self) => get(self).behavior);
  host.method(CLASS, false, "setFormatterBehavior:", (self, args) => {
    get(self).behavior = args(Argument.First);
  });
  host.method(CLASS, true, "defaultFormatterBehavior", () => defaults.behavior);
  host.method(CLASS, true, "setDefaultFormatterBehavior:", (_type, args) => {
    defaults.behavior = args(Argument.First);
  });
  host.method(CLASS, true, "localizedStringFromDate:dateStyle:timeStyle:", (_type, args) => {
    if (!args(Argument.First)) return 0;
    const locale = host.localeIdentifier(host.currentLocale());
    return host.string(
      formatPattern(
        patternForStyles(args(Argument.Second), args(Argument.Third), locale),
        host.unixSeconds(args(Argument.First)),
        { symbols: { identifier: locale, overrides: new Map() }, zone: host.defaultZone() },
      ),
    );
  });
}
