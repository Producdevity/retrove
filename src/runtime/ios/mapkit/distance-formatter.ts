import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { MapHost } from "./host";
import { doubleAt } from "./values";

const FORMATTER = "MKDistanceFormatter";
const USES_METRIC = "kCFLocaleUsesMetricSystemKey";
/** MKDistanceFormatterUnits. */
const Units = { Default: 0, Metric: 1, Imperial: 2, ImperialWithYards: 3 } as const;
/** MKDistanceFormatterUnitStyle; the default is the abbreviated one. */
const FULL_STYLE = 2;

interface Unit {
  readonly meters: number;
  readonly short: string;
  readonly singular: string;
  readonly plural: string;
}
const METER: Unit = { meters: 1, short: "m", singular: "meter", plural: "meters" };
const KILOMETER: Unit = {
  meters: 1000,
  short: "km",
  singular: "kilometer",
  plural: "kilometers",
};
const FOOT: Unit = { meters: 0.3048, short: "ft", singular: "foot", plural: "feet" };
const YARD: Unit = { meters: 0.9144, short: "yd", singular: "yard", plural: "yards" };
const MILE: Unit = { meters: 1609.344, short: "mi", singular: "mile", plural: "miles" };
const UNITS = [KILOMETER, METER, MILE, YARD, FOOT];

/** From here on a distance is in kilometers. */
const KILOMETER_FROM_METERS = 1000;
/** A tenth of a mile, from which on a distance is in miles. */
const MILE_FROM_METERS = 160.9344;
/** Large units have a decimal up to this many of them. */
const DECIMAL_BELOW = 10;
/** Small units are rounded to this many significant digits. */
const SMALL_DIGITS = 2;
const NUMBER = /-?\d+(?:[.,]\d+)?/u;

export interface DistanceStyle {
  readonly units: number;
  readonly full: boolean;
  readonly language?: string | undefined;
}

export function formatDistance(meters: number, { units, full, language }: DistanceStyle): string {
  const metric = units === Units.Metric,
    large = meters >= (metric ? KILOMETER_FROM_METERS : MILE_FROM_METERS);
  const small = units === Units.ImperialWithYards ? YARD : FOOT;
  const unit = metric ? (large ? KILOMETER : METER) : large ? MILE : small;
  const amount = meters / unit.meters;
  const digits = large
    ? { maximumFractionDigits: amount < DECIMAL_BELOW ? 1 : 0 }
    : { maximumSignificantDigits: SMALL_DIGITS };
  const text = new Intl.NumberFormat(language, digits).format(amount);
  if (!full) return `${text} ${unit.short}`;
  return `${text} ${text === "1" ? unit.singular : unit.plural}`;
}
/** The meters a text such as "0.25 miles" gives, or -1. A number alone is in the usual unit. */
export function parseDistance(text: string, units: number): number {
  const number = NUMBER.exec(text);
  if (!number) return -1;
  const name = text
    .slice(number.index + number[0].length)
    .trim()
    .toLowerCase();
  const unit = name
    ? UNITS.find(({ short, singular, plural }) => [short, singular, plural].includes(name))
    : units === Units.Metric
      ? METER
      : FOOT;
  return unit ? Number(number[0].replace(",", ".")) * unit.meters : -1;
}

export function installDistanceFormatter(host: MapHost): void {
  host.hostClass(FORMATTER, "NSFormatter");
  const values = installInstanceValues(host, FORMATTER, {
    objects: ["locale"],
    words: { units: Units.Default, unitStyle: 0 },
  });
  const locale = async (self: number): Promise<number> =>
    values.get(self, "locale") || host.create("NSLocale", "currentLocale");
  host.method(FORMATTER, false, "locale", locale);
  const unitsOf = async (self: number): Promise<number> => {
    const units = values.get(self, "units");
    if (units !== Units.Default) return units;
    const metric = await host.object(await locale(self), "objectForKey:", [
      host.string(USES_METRIC),
    ]);
    return metric && (await host.object(metric, "boolValue")) ? Units.Metric : Units.Imperial;
  };
  const languageOf = async (self: number): Promise<string | undefined> => {
    const identifier = await host.object(await locale(self), "localeIdentifier");
    const [name = ""] = host.text(identifier).replaceAll("_", "-").split("@");
    try {
      return Intl.getCanonicalLocales(name)[0];
    } catch {
      return undefined;
    }
  };
  const format = async (self: number, meters: number): Promise<number> =>
    host.string(
      formatDistance(meters, {
        units: await unitsOf(self),
        full: values.get(self, "unitStyle") === FULL_STYLE,
        language: await languageOf(self),
      }),
    );
  host.method(FORMATTER, false, "stringFromDistance:", (self, args) =>
    format(self, doubleAt(args, 0)),
  );
  host.method(FORMATTER, false, "distanceFromString:", async (self, args) => {
    const text = args(Argument.First);
    return doubleBits(text ? parseDistance(host.text(text), await unitsOf(self)) : -1);
  });
}
