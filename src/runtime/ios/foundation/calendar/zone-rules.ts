import { SECONDS_PER_DAY, DAYS_PER_WEEK } from "./gregorian";
import { MILLISECONDS_PER_SECOND, offsetForZone } from "./zone";
import type { TimeZone } from "./zone";

const SEARCH_YEARS = 2;
const JANUARY = 0;
const JULY = 6;
const HALF = 2;
const DAYS_PER_YEAR = 366;
const SEARCH_STEP_SECONDS = DAYS_PER_WEEK * SECONDS_PER_DAY;
/** NSTimeZoneNameStyle. */
export const NameStyle = {
  Standard: 0,
  ShortStandard: 1,
  DaylightSaving: 2,
  ShortDaylightSaving: 3,
  Generic: 4,
  ShortGeneric: 5,
} as const;
const INTL_NAMES = [
  "long",
  "short",
  "long",
  "short",
  "longGeneric",
  "shortGeneric",
] as const satisfies readonly Intl.DateTimeFormatOptions["timeZoneName"][];

function yearStart(seconds: number, month: number): number {
  const year = new Date(seconds * MILLISECONDS_PER_SECOND).getUTCFullYear();
  return Date.UTC(year, month, 1) / MILLISECONDS_PER_SECOND;
}

/** The offset without daylight saving: the smaller of the January and July offsets. */
export function standardOffset(zone: TimeZone, seconds: number): number {
  return Math.min(
    offsetForZone(zone, yearStart(seconds, JANUARY)),
    offsetForZone(zone, yearStart(seconds, JULY)),
  );
}
export function daylightOffset(zone: TimeZone, seconds: number): number {
  return offsetForZone(zone, seconds) - standardOffset(zone, seconds);
}

/** The first moment after `seconds` at which the zone's offset changes, within two years. */
export function nextTransition(zone: TimeZone, seconds: number): number | undefined {
  if (zone.offset !== undefined) return undefined;
  const base = offsetForZone(zone, seconds);
  let low = seconds;
  const limit = seconds + SEARCH_YEARS * DAYS_PER_YEAR * SECONDS_PER_DAY;
  for (let probe = seconds + SEARCH_STEP_SECONDS; probe <= limit; probe += SEARCH_STEP_SECONDS) {
    if (offsetForZone(zone, probe) !== base) return bisect(zone, base, low, probe);
    low = probe;
  }
  return undefined;
}
function bisect(zone: TimeZone, base: number, before: number, after: number): number {
  let low = Math.floor(before);
  let high = Math.ceil(after);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / HALF);
    if (offsetForZone(zone, middle) === base) low = middle;
    else high = middle;
  }
  return high;
}

export function localizedZoneName(
  zone: TimeZone,
  style: number,
  tag: string,
  seconds: number,
): string | undefined {
  const option = INTL_NAMES[style];
  if (!option || zone.offset !== undefined) return undefined;
  const daylight = style === NameStyle.DaylightSaving || style === NameStyle.ShortDaylightSaving;
  const year = yearStart(seconds, JANUARY);
  const sample = [year, yearStart(seconds, JULY)].find(
    (candidate) => daylightOffset(zone, candidate) > 0 === daylight,
  );
  const parts = new Intl.DateTimeFormat(tag, {
    timeZone: zone.name,
    timeZoneName: option,
  }).formatToParts(new Date((sample ?? year) * MILLISECONDS_PER_SECOND));
  return parts.find((entry) => entry.type === "timeZoneName")?.value;
}
