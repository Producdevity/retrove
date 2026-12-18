import { bridge } from "./bridge";
import { NumberFormatterKey } from "./formatter-keys";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Kind = "text" | "integer" | "boolean" | "number";
interface Property {
  getter: string;
  kind: Kind;
}
const TEXT_PROPERTIES: Readonly<Record<string, string>> = {
  [NumberFormatterKey.CurrencyCode]: "currencyCode",
  [NumberFormatterKey.DecimalSeparator]: "decimalSeparator",
  [NumberFormatterKey.CurrencyDecimalSeparator]: "currencyDecimalSeparator",
  [NumberFormatterKey.GroupingSeparator]: "groupingSeparator",
  [NumberFormatterKey.CurrencyGroupingSeparator]: "currencyGroupingSeparator",
  [NumberFormatterKey.PercentSymbol]: "percentSymbol",
  [NumberFormatterKey.ZeroSymbol]: "zeroSymbol",
  [NumberFormatterKey.NaNSymbol]: "notANumberSymbol",
  [NumberFormatterKey.InfinitySymbol]: "positiveInfinitySymbol",
  [NumberFormatterKey.MinusSign]: "minusSign",
  [NumberFormatterKey.PlusSign]: "plusSign",
  [NumberFormatterKey.CurrencySymbol]: "currencySymbol",
  [NumberFormatterKey.ExponentSymbol]: "exponentSymbol",
  [NumberFormatterKey.PaddingCharacter]: "paddingCharacter",
  [NumberFormatterKey.PositivePrefix]: "positivePrefix",
  [NumberFormatterKey.PositiveSuffix]: "positiveSuffix",
  [NumberFormatterKey.NegativePrefix]: "negativePrefix",
  [NumberFormatterKey.NegativeSuffix]: "negativeSuffix",
  [NumberFormatterKey.PerMillSymbol]: "perMillSymbol",
  [NumberFormatterKey.InternationalCurrencySymbol]: "internationalCurrencySymbol",
};
const INTEGER_PROPERTIES: Readonly<Record<string, string>> = {
  [NumberFormatterKey.MinIntegerDigits]: "minimumIntegerDigits",
  [NumberFormatterKey.MaxIntegerDigits]: "maximumIntegerDigits",
  [NumberFormatterKey.MinFractionDigits]: "minimumFractionDigits",
  [NumberFormatterKey.MaxFractionDigits]: "maximumFractionDigits",
  [NumberFormatterKey.GroupingSize]: "groupingSize",
  [NumberFormatterKey.SecondaryGroupingSize]: "secondaryGroupingSize",
  [NumberFormatterKey.RoundingMode]: "roundingMode",
  [NumberFormatterKey.FormatWidth]: "formatWidth",
  [NumberFormatterKey.PaddingPosition]: "paddingPosition",
  [NumberFormatterKey.MinSignificantDigits]: "minimumSignificantDigits",
  [NumberFormatterKey.MaxSignificantDigits]: "maximumSignificantDigits",
};
const BOOLEAN_PROPERTIES: Readonly<Record<string, string>> = {
  [NumberFormatterKey.AlwaysShowDecimalSeparator]: "alwaysShowsDecimalSeparator",
  [NumberFormatterKey.UseGroupingSeparator]: "usesGroupingSeparator",
  [NumberFormatterKey.IsLenient]: "isLenient",
  [NumberFormatterKey.UseSignificantDigits]: "usesSignificantDigits",
};
const NUMBER_PROPERTIES: Readonly<Record<string, string>> = {
  [NumberFormatterKey.RoundingIncrement]: "roundingIncrement",
  [NumberFormatterKey.Multiplier]: "multiplier",
};
const KINDS: readonly [Readonly<Record<string, string>>, Kind][] = [
  [TEXT_PROPERTIES, "text"],
  [INTEGER_PROPERTIES, "integer"],
  [BOOLEAN_PROPERTIES, "boolean"],
  [NUMBER_PROPERTIES, "number"],
];
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

function propertyOf(key: string): Property | undefined {
  for (const [names, kind] of KINDS) {
    const getter = names[key];
    if (getter) return { getter, kind };
  }
  return undefined;
}

/** The NSNumberFormatter setter, which differs from `set<Getter>:` for the Boolean properties. */
function setterOf(property: Property): string {
  if (property.getter === "isLenient") return "setLenient:";
  if (property.getter === "alwaysShowsDecimalSeparator") return "setAlwaysShowsDecimalSeparator:";
  return `set${capitalized(property.getter)}:`;
}

/** CFNumberFormatterCopyProperty and CFNumberFormatterSetProperty over the bridged formatter. */
export function numberFormatterProperties(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const text = (key: number): string => (key ? host.text(key) : "");
  const copyProperty = async (self: number, key: string): Promise<number> => {
    if (key === NumberFormatterKey.DefaultFormat) return tools.copy(self, "defaultFormat");
    const property = propertyOf(key);
    if (!property) return 0;
    if (property.kind === "text" || property.kind === "number")
      return tools.copy(self, property.getter);
    const value = Number(await host.send(self, property.getter));
    return host.retain(host.foundation.number(property.kind === "boolean" ? value !== 0 : value));
  };
  const setProperty = async (self: number, key: string, value: number): Promise<void> => {
    const property = propertyOf(key);
    if (!property || !value) return;
    const word =
      property.kind === "text" || property.kind === "number"
        ? value
        : property.kind === "boolean"
          ? Number(host.foundation.unbox(value) === true || host.foundation.unbox(value) === 1)
          : Number(host.foundation.unbox(value));
    await host.send(self, setterOf(property), [word]);
  };
  return {
    _CFNumberFormatterCopyProperty: (a) => copyProperty(a(0), text(a(Argument.Second))),
    _CFNumberFormatterSetProperty: (a) =>
      setProperty(a(0), text(a(Argument.Second)), a(Argument.Third)),
  };
}
