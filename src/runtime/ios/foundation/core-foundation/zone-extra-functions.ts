import type { Bridge } from "./bridge";
import { allocatorDenied } from "./allocator";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const ZONE = "NSTimeZone";

/**
 * CFTimeZone functions beyond the ones that map one to one onto NSTimeZone. CFTimeZoneGetData
 * returns NULL: zones come from the browser's Intl data, which has no TZif bytes to hand out.
 */
export function zoneExtraFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const zone = tools.cls(ZONE);
  return {
    _CFTimeZoneCreate: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(zone, "timeZoneWithName:data:", [a(Argument.Second), a(Argument.Third)]),
    _CFTimeZoneCopyLocalizedName: (a) =>
      tools.copy(a(0), "localizedName:locale:", [a(Argument.Second), a(Argument.Third)]),
    _CFTimeZoneGetData: () => 0,
    _CFTimeZoneSetAbbreviationDictionary: async (a) => {
      await host.send(zone, "setAbbreviationDictionary:", [a(0)]);
    },
  };
}
