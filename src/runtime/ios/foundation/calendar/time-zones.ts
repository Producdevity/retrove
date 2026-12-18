import { doubleBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { FoundationHost } from "../../objc/host";
import {
  MILLISECONDS_PER_SECOND,
  abbreviatedZone,
  currentAbbreviations,
  fixedZone,
  namedZone,
  offsetForZone,
  replaceAbbreviations,
  systemZone,
  zoneAbbreviation,
} from "./zone";
import type { TimeZone } from "./zone";
import { daylightOffset, localizedZoneName, nextTransition } from "./zone-rules";

const ZONE_CLASS = "NSTimeZone";
const GMT_NAME = "GMT";
export interface TimeZoneHost extends FoundationHost {
  dateSeconds(pointer: number): number;
  createDate(unixSeconds: number): number;
  property(value: unknown): number;
  unbox(pointer: number): unknown;
  /** The BCP 47 tag of an NSLocale, or of the current locale for nil. */
  localeTag(locale: number): string;
}
/** The zone NSTimeZone's defaultTimeZone answers; unset means the system zone. */
export interface ZoneDefaults {
  zone: TimeZone | undefined;
}
export interface TimeZones {
  get: (pointer: number) => TimeZone;
  create: (zone: TimeZone) => number;
  defaultZone: () => TimeZone;
}

export function installTimeZones(host: TimeZoneHost): TimeZones {
  const cls = host.hostClass(ZONE_CLASS, "NSObject"),
    zones = new Map<number, TimeZone>(),
    defaults: ZoneDefaults = { zone: undefined };
  const create = (zone: TimeZone): number => {
    const pointer = host.alloc(cls);
    zones.set(pointer, zone);
    return host.autorelease(pointer);
  };
  const get = (pointer: number): TimeZone => {
    const zone = zones.get(pointer);
    if (!zone) throw new Error("Uninitialized NSTimeZone receiver.");
    return zone;
  };
  const defaultZone = () => defaults.zone ?? systemZone();
  host.method(ZONE_CLASS, true, "systemTimeZone", () => create(systemZone()));
  for (const selector of ["defaultTimeZone", "localTimeZone"])
    host.method(ZONE_CLASS, true, selector, () => create(defaultZone()));
  host.method(ZONE_CLASS, true, "setDefaultTimeZone:", (_self, args) => {
    defaults.zone = args(0) ? get(args(0)) : undefined;
  });
  host.method(ZONE_CLASS, true, "resetSystemTimeZone", () => {
    defaults.zone = undefined;
  });
  host.method(ZONE_CLASS, true, "timeZoneWithName:", (_self, args) => {
    const zone = args(0) ? namedZone(host.text(args(0))) : undefined;
    return zone ? create(zone) : 0;
  });
  host.method(ZONE_CLASS, true, "timeZoneWithAbbreviation:", (_self, args) => {
    const zone = args(0) ? abbreviatedZone(host.text(args(0))) : undefined;
    return zone ? create(zone) : 0;
  });
  host.method(ZONE_CLASS, true, "timeZoneForSecondsFromGMT:", (_self, args) =>
    create(fixedZone(args(0) | 0)),
  );
  installLookups(host, zones, create);
  installIdentity(host, get);
  installDaylightSaving(host, get);
  for (const selector of ["copy", "copyWithZone:"])
    host.method(ZONE_CLASS, false, selector, (self) => host.retain(self));
  host.method(ZONE_CLASS, false, "dealloc", (self) => {
    zones.delete(self);
    host.destroy(self);
  });
  return { get, create, defaultZone };
}

function installLookups(
  host: TimeZoneHost,
  zones: Map<number, TimeZone>,
  create: (zone: TimeZone) => number,
): void {
  const initialize = async (self: number, name: number): Promise<number> => {
    const zone = name ? namedZone(host.text(name)) : undefined;
    if (zone) {
      zones.set(self, zone);
      return self;
    }
    await host.release(self);
    return 0;
  };
  host.method(ZONE_CLASS, false, "initWithName:", (self, args) => initialize(self, args(0)));
  host.method(ZONE_CLASS, false, "initWithName:data:", (self, args) => initialize(self, args(0)));
  host.method(ZONE_CLASS, true, "timeZoneWithName:data:", (_self, args) => {
    const zone = args(0) ? namedZone(host.text(args(0))) : undefined;
    return zone ? create(zone) : 0;
  });
  host.method(ZONE_CLASS, true, "knownTimeZoneNames", () =>
    host.property([GMT_NAME, ...Intl.supportedValuesOf("timeZone")]),
  );
  host.method(ZONE_CLASS, true, "setAbbreviationDictionary:", (_self, args) => {
    const table = args(0) ? host.unbox(args(0)) : undefined;
    if (!table || typeof table !== "object") return;
    const entries = Object.entries(table).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    replaceAbbreviations(Object.fromEntries(entries));
  });
  host.method(ZONE_CLASS, true, "abbreviationDictionary", () =>
    host.property({ ...currentAbbreviations() }),
  );
}

function installIdentity(host: TimeZoneHost, get: (pointer: number) => TimeZone): void {
  const now = () => Date.now() / MILLISECONDS_PER_SECOND;
  host.method(ZONE_CLASS, false, "name", (self) => host.string(get(self).name));
  host.method(ZONE_CLASS, false, "abbreviation", (self) => {
    const zone = get(self);
    return host.string(zone.offset === undefined ? zoneAbbreviation(zone, now()) : zone.name);
  });
  host.method(ZONE_CLASS, false, "abbreviationForDate:", (self, args) => {
    const zone = get(self);
    return host.string(
      zone.offset === undefined ? zoneAbbreviation(zone, host.dateSeconds(args(0))) : zone.name,
    );
  });
  host.method(ZONE_CLASS, false, "secondsFromGMT", (self) => offsetForZone(get(self), now()));
  host.method(ZONE_CLASS, false, "secondsFromGMTForDate:", (self, args) =>
    offsetForZone(get(self), host.dateSeconds(args(0))),
  );
  host.method(ZONE_CLASS, false, "isEqualToTimeZone:", (self, args) => {
    const other = args(0) ? get(args(0)) : undefined;
    return Number(other !== undefined && other.name === get(self).name);
  });
  host.method(ZONE_CLASS, false, "localizedName:locale:", (self, args) => {
    const zone = get(self);
    const name = localizedZoneName(zone, args(0), host.localeTag(args(1)), now());
    return host.string(name ?? zone.name);
  });
}

function installDaylightSaving(host: TimeZoneHost, get: (pointer: number) => TimeZone): void {
  const now = () => Date.now() / MILLISECONDS_PER_SECOND;
  host.method(ZONE_CLASS, false, "isDaylightSavingTime", (self) =>
    Number(daylightOffset(get(self), now()) > 0),
  );
  host.method(ZONE_CLASS, false, "isDaylightSavingTimeForDate:", (self, args) =>
    Number(daylightOffset(get(self), host.dateSeconds(args(0))) > 0),
  );
  host.method(ZONE_CLASS, false, "daylightSavingTimeOffset", (self) =>
    doubleBits(daylightOffset(get(self), now())),
  );
  host.method(ZONE_CLASS, false, "daylightSavingTimeOffsetForDate:", (self, args) =>
    doubleBits(daylightOffset(get(self), host.dateSeconds(args(Argument.First)))),
  );
  const transition = (self: number, seconds: number): number => {
    const next = nextTransition(get(self), seconds);
    return next === undefined ? 0 : host.createDate(next);
  };
  host.method(ZONE_CLASS, false, "nextDaylightSavingTimeTransition", (self) =>
    transition(self, now()),
  );
  host.method(ZONE_CLASS, false, "nextDaylightSavingTimeTransitionAfterDate:", (self, args) =>
    transition(self, host.dateSeconds(args(0))),
  );
}
