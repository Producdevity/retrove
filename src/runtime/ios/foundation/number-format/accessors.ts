import { Argument, type FoundationHost } from "../../objc/host";
import { applyPattern, patternOf } from "./pattern";
import { resolve } from "./resolve";
import { Style, TEXT_KEYS, applyStyle, newState, type NumberState } from "./state";

const CLASS = "NSNumberFormatter";
const UNBOUNDED_INTEGER_DIGITS = 2_000_000_000;
const PERCENT_MULTIPLIER = 100;
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

export interface AccessorHost extends FoundationHost {
  number(value: number): number;
  numberValue(pointer: number): number | undefined;
  localeIdentifier(locale: number): string;
  currentLocale(): number;
}

type IntegerField =
  | "minimumInteger"
  | "maximumInteger"
  | "minimumFraction"
  | "maximumFraction"
  | "minimumSignificant"
  | "maximumSignificant"
  | "groupingSize"
  | "secondaryGroupingSize"
  | "roundingMode"
  | "formatWidth"
  | "paddingPosition";
type FlagField = "alwaysDecimal" | "lenient" | "allowsFloats" | "significant";

const INTEGERS: Readonly<Record<string, IntegerField>> = {
  minimumIntegerDigits: "minimumInteger",
  maximumIntegerDigits: "maximumInteger",
  minimumFractionDigits: "minimumFraction",
  maximumFractionDigits: "maximumFraction",
  minimumSignificantDigits: "minimumSignificant",
  maximumSignificantDigits: "maximumSignificant",
  groupingSize: "groupingSize",
  secondaryGroupingSize: "secondaryGroupingSize",
  roundingMode: "roundingMode",
  formatWidth: "formatWidth",
  paddingPosition: "paddingPosition",
};
const FLAGS: Readonly<Record<string, [setter: string, field: FlagField]>> = {
  alwaysShowsDecimalSeparator: ["setAlwaysShowsDecimalSeparator:", "alwaysDecimal"],
  isLenient: ["setLenient:", "lenient"],
  allowsFloats: ["setAllowsFloats:", "allowsFloats"],
  usesSignificantDigits: ["setUsesSignificantDigits:", "significant"],
};

export function installAccessors(
  host: AccessorHost,
  get: (self: number) => NumberState,
  identifier: (state: NumberState) => string,
): void {
  const resolved = (self: number): ReturnType<typeof resolve> => {
    const state = get(self);
    return resolve(state, identifier(state));
  };
  for (const key of TEXT_KEYS) {
    host.method(CLASS, false, key, (self) => host.string(resolved(self).text[key]));
    host.method(CLASS, false, `set${capitalized(key)}:`, (self, args) => {
      const value = args(Argument.First);
      if (value) get(self).text.set(key, host.text(value));
      else get(self).text.delete(key);
    });
  }
  installIntegers(host, get, resolved);
  for (const [getter, [setter, field]] of Object.entries(FLAGS)) {
    host.method(CLASS, false, getter, (self) => Number(get(self)[field]));
    host.method(CLASS, false, setter, (self, args) => {
      get(self)[field] = args(Argument.First) !== 0;
    });
  }
  host.method(CLASS, false, "usesGroupingSeparator", (self) => Number(resolved(self).grouping));
  host.method(CLASS, false, "setUsesGroupingSeparator:", (self, args) => {
    get(self).grouping = args(Argument.First) !== 0;
  });
  host.method(CLASS, false, "roundingIncrement", (self) =>
    host.number(get(self).roundingIncrement),
  );
  host.method(CLASS, false, "setRoundingIncrement:", (self, args) => {
    get(self).roundingIncrement = host.numberValue(args(Argument.First)) ?? 0;
  });
  host.method(CLASS, false, "multiplier", (self) => {
    const state = get(self);
    return host.number(
      state.multiplier ?? (state.style === Style.Percent ? PERCENT_MULTIPLIER : 1),
    );
  });
  host.method(CLASS, false, "setMultiplier:", (self, args) => {
    get(self).multiplier = host.numberValue(args(Argument.First));
  });
  installFormats(host, get, identifier);
}

function installIntegers(
  host: AccessorHost,
  get: (self: number) => NumberState,
  resolved: (self: number) => ReturnType<typeof resolve>,
): void {
  const effective = (self: number, field: IntegerField): number => {
    const value = resolved(self);
    const state = get(self);
    switch (field) {
      case "minimumInteger":
        return value.minimumInteger;
      case "maximumInteger":
        return value.maximumInteger ?? UNBOUNDED_INTEGER_DIGITS;
      case "minimumFraction":
        return value.minimumFraction;
      case "maximumFraction":
        return value.maximumFraction;
      case "minimumSignificant":
        return value.minimumSignificant;
      case "maximumSignificant":
        return value.maximumSignificant;
      case "groupingSize":
        return value.primary;
      case "secondaryGroupingSize":
        return value.secondary;
      default:
        return state[field];
    }
  };
  for (const [getter, field] of Object.entries(INTEGERS)) {
    host.method(CLASS, false, getter, (self) => effective(self, field));
    host.method(CLASS, false, `set${capitalized(getter)}:`, (self, args) => {
      get(self)[field] = args(Argument.First);
    });
  }
}

function installFormats(
  host: AccessorHost,
  get: (self: number) => NumberState,
  identifier: (state: NumberState) => string,
): void {
  const pattern = (self: number, positiveOnly: boolean): number => {
    const state = get(self);
    return host.string(patternOf(state, identifier(state), positiveOnly));
  };
  const apply = (self: number, value: number): void => {
    const state = get(self);
    if (value) applyPattern(state, host.text(value), identifier(state));
  };
  host.method(CLASS, false, "format", (self) => pattern(self, false));
  host.method(CLASS, false, "setFormat:", (self, args) => apply(self, args(Argument.First)));
  host.method(CLASS, false, "positiveFormat", (self) => pattern(self, true));
  host.method(CLASS, false, "setPositiveFormat:", (self, args) =>
    apply(self, args(Argument.First)),
  );
  host.method(CLASS, false, "defaultFormat", (self) => {
    const state = get(self);
    const fresh = newState(state.style);
    fresh.text = new Map([...state.text].filter(([key]) => key === "currencyCode"));
    return host.string(patternOf(fresh, identifier(state)));
  });
  host.method(CLASS, false, "negativeFormat", (self) => {
    const state = get(self);
    const full = patternOf(state, identifier(state));
    const [positive = "", negative] = full.split(";");
    return host.string(negative ?? `-${positive}`);
  });
  host.method(CLASS, false, "setNegativeFormat:", (self, args) => {
    const state = get(self);
    if (!args(Argument.First)) return;
    const text = host.text(args(Argument.First));
    const positive = patternOf(state, identifier(state), true);
    applyPattern(state, `${positive};${text}`, identifier(state));
  });
  host.method(CLASS, false, "setNumberStyle:", (self, args) => {
    applyStyle(get(self), args(Argument.First));
  });
}
