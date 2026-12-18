import { PaddingPosition, RoundingMode, Style, type NumberState } from "./state";
import { resolve, type Resolved } from "./resolve";

type RoundingOptions = Pick<Intl.NumberFormatOptions, "roundingMode">;
const PERCENT_MULTIPLIER = 100;
const HALF = 0.5;
const PAIR = 2;
const MIN_DIGITS_FLOOR = 1;
const INTL_MODES: Readonly<Record<number, RoundingOptions["roundingMode"]>> = {
  [RoundingMode.Ceiling]: "ceil",
  [RoundingMode.Floor]: "floor",
  [RoundingMode.Down]: "trunc",
  [RoundingMode.Up]: "expand",
  [RoundingMode.HalfEven]: "halfEven",
  [RoundingMode.HalfDown]: "halfTrunc",
  [RoundingMode.HalfUp]: "halfExpand",
};
const BODY_TYPES = new Set([
  "integer",
  "decimal",
  "fraction",
  "exponentSeparator",
  "exponentMinusSign",
  "exponentInteger",
]);

/** Rounds a quotient to an integer in the formatter's mode. */
export function roundQuotient(value: number, mode: number): number {
  const floor = Math.floor(value),
    fraction = value - floor;
  switch (mode) {
    case RoundingMode.Ceiling:
      return Math.ceil(value);
    case RoundingMode.Floor:
      return floor;
    case RoundingMode.Down:
      return Math.trunc(value);
    case RoundingMode.Up:
      return value < 0 ? Math.floor(value) : Math.ceil(value);
    case RoundingMode.HalfDown:
      return fraction === HALF ? (value < 0 ? Math.ceil(value) : floor) : Math.round(value);
    case RoundingMode.HalfUp:
      return fraction === HALF ? (value < 0 ? floor : floor + 1) : Math.round(value);
    default:
      return fraction === HALF ? (floor % PAIR === 0 ? floor : floor + 1) : Math.round(value);
  }
}

function integerGroups(
  digits: string,
  primary: number,
  secondary: number,
  separator: string,
): string {
  if (primary <= 0 || digits.length <= primary) return digits;
  const characters = Array.from(digits);
  const head = characters.slice(0, -primary).join("");
  const tail = characters.slice(-primary).join("");
  const groups: string[] = [];
  let rest = Array.from(head);
  const size = secondary > 0 ? secondary : primary;
  while (rest.length > size) {
    groups.unshift(rest.slice(-size).join(""));
    rest = rest.slice(0, -size);
  }
  groups.unshift(rest.join(""));
  return [...groups, tail].join(separator);
}

function intlOptions(
  state: NumberState,
  resolved: Resolved,
  percent: boolean,
): Intl.NumberFormatOptions & RoundingOptions {
  const scientific = state.style === Style.Scientific;
  const significant =
    state.significant ||
    (scientific && state.minimumFraction === undefined && state.maximumFraction === undefined);
  const base: Intl.NumberFormatOptions & RoundingOptions = {
    style: percent ? "percent" : "decimal",
    useGrouping: false,
    minimumIntegerDigits: Math.max(resolved.minimumInteger, MIN_DIGITS_FLOOR),
    roundingMode: INTL_MODES[state.roundingMode] ?? "halfEven",
    signDisplay: "auto",
  };
  if (scientific) base.notation = "scientific";
  if (significant) {
    base.minimumSignificantDigits = resolved.minimumSignificant;
    base.maximumSignificantDigits = Math.max(
      resolved.maximumSignificant,
      resolved.minimumSignificant,
    );
  } else {
    base.minimumFractionDigits = resolved.minimumFraction;
    base.maximumFractionDigits = resolved.maximumFraction;
  }
  return base;
}

interface Body {
  text: string;
  negative: boolean;
}

function body(state: NumberState, resolved: Resolved, value: number): Body {
  const percent =
    state.style === Style.Percent &&
    (state.multiplier ?? PERCENT_MULTIPLIER) === PERCENT_MULTIPLIER;
  let scaled = value;
  if (!percent && state.multiplier !== undefined) scaled = value * state.multiplier;
  if (state.roundingIncrement > 0)
    scaled =
      roundQuotient(scaled / state.roundingIncrement, state.roundingMode) * state.roundingIncrement;
  const parts = new Intl.NumberFormat(
    resolved.tag,
    intlOptions(state, resolved, percent),
  ).formatToParts(scaled);
  const currency = state.style === Style.Currency;
  const decimal = resolved.text[currency ? "currencyDecimalSeparator" : "decimalSeparator"];
  const group = resolved.text[currency ? "currencyGroupingSeparator" : "groupingSeparator"];
  let text = "";
  let hasDecimal = false;
  for (const part of parts) {
    if (!BODY_TYPES.has(part.type)) continue;
    if (part.type === "integer") {
      const digits =
        resolved.maximumInteger === undefined
          ? part.value
          : Array.from(part.value).slice(-resolved.maximumInteger).join("");
      text += resolved.grouping
        ? integerGroups(digits, resolved.primary, resolved.secondary, group)
        : digits;
    } else if (part.type === "decimal") {
      hasDecimal = true;
      text += decimal;
    } else if (part.type === "exponentSeparator") text += resolved.text.exponentSymbol;
    else text += part.value;
  }
  if (state.alwaysDecimal && !hasDecimal) text += decimal;
  return { text, negative: parts.some((part) => part.type === "minusSign") };
}

function pad(
  state: NumberState,
  resolved: Resolved,
  prefix: string,
  text: string,
  suffix: string,
): string {
  const fill = state.formatWidth - Array.from(prefix + text + suffix).length;
  const filler = fill > 0 ? (resolved.text.paddingCharacter || " ").repeat(fill) : "";
  switch (state.paddingPosition) {
    case PaddingPosition.BeforePrefix:
      return filler + prefix + text + suffix;
    case PaddingPosition.AfterPrefix:
      return prefix + filler + text + suffix;
    case PaddingPosition.BeforeSuffix:
      return prefix + text + filler + suffix;
    default:
      return prefix + text + suffix + filler;
  }
}

export function formatNumber(state: NumberState, value: number, identifier: string): string {
  const resolved = resolve(state, identifier);
  const { text } = resolved;
  if (Number.isNaN(value)) return text.notANumberSymbol;
  if (value === 0 && text.zeroSymbol && !Object.is(value, -0)) return text.zeroSymbol;
  const negative = value < 0 || Object.is(value, -0);
  if (!Number.isFinite(value)) {
    const symbol = negative ? text.negativeInfinitySymbol : text.positiveInfinitySymbol;
    return negative
      ? symbol
      : pad(state, resolved, text.positivePrefix, symbol, text.positiveSuffix);
  }
  const formatted = body(state, resolved, value);
  return formatted.negative
    ? pad(state, resolved, text.negativePrefix, formatted.text, text.negativeSuffix)
    : pad(state, resolved, text.positivePrefix, formatted.text, text.positiveSuffix);
}
