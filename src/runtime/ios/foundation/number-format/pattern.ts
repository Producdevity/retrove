import { resolve, type Resolved } from "./resolve";
import { Style, applyStyle, type NumberState } from "./state";

const CURRENCY_SIGN = "¤";
const PER_MILL_SIGN = "‰";
const SPECIAL = /[#0,.;'E]/u;
const NUMBER_BODY = /[#0,.]/u;
const EXPONENT = /E0+/u;
const SECOND_LAST = 2;
const MINIMUM_GROUPS_FOR_SECONDARY = 2;

function quoted(text: string): string {
  return SPECIAL.test(text) ? `'${text.replaceAll("'", "''")}'` : text;
}

function encodeAffix(text: string, resolved: Resolved): string {
  const symbols: [string, string][] = [
    [resolved.text.currencySymbol, CURRENCY_SIGN],
    [resolved.text.percentSymbol, "%"],
    [resolved.text.perMillSymbol, PER_MILL_SIGN],
  ];
  let result = "";
  let rest = text;
  while (rest) {
    const match = symbols.find(([symbol]) => symbol && rest.startsWith(symbol));
    if (match) {
      result += match[1];
      rest = rest.slice(match[0].length);
    } else {
      result += quoted(Array.from(rest)[0] ?? "");
      rest = rest.slice((Array.from(rest)[0] ?? "").length);
    }
  }
  return result;
}

function integerPattern(resolved: Resolved): string {
  const double = resolved.secondary !== resolved.primary;
  const total = Math.max(
    resolved.minimumInteger,
    resolved.grouping ? resolved.primary + (double ? resolved.secondary : 0) + 1 : 1,
  );
  const digits: string[] = Array.from({ length: total }, (_unused, index) =>
    index >= total - resolved.minimumInteger ? "0" : "#",
  );
  if (resolved.grouping) {
    digits.splice(total - resolved.primary, 0, ",");
    if (double) digits.splice(total - resolved.primary - resolved.secondary, 0, ",");
  }
  return digits.join("");
}

function bodyPattern(state: NumberState, resolved: Resolved): string {
  if (state.style === Style.Scientific) return "#E0";
  const fraction = resolved.maximumFraction;
  const optional = Math.max(fraction - resolved.minimumFraction, 0);
  const decimal =
    fraction > 0 || state.alwaysDecimal
      ? `.${"0".repeat(resolved.minimumFraction)}${"#".repeat(optional)}`
      : "";
  return integerPattern(resolved) + decimal;
}

/** The ICU pattern for a formatter, with the negative half only when it is not the default. */
export function patternOf(state: NumberState, identifier: string, positiveOnly = false): string {
  const resolved = resolve(state, identifier);
  const { text } = resolved;
  const body = bodyPattern(state, resolved);
  const positive = `${encodeAffix(text.positivePrefix, resolved)}${body}${encodeAffix(text.positiveSuffix, resolved)}`;
  const implied =
    text.negativePrefix === text.minusSign + text.positivePrefix &&
    text.negativeSuffix === text.positiveSuffix;
  if (positiveOnly || implied) return positive;
  return `${positive};${encodeAffix(text.negativePrefix, resolved)}${body}${encodeAffix(text.negativeSuffix, resolved)}`;
}

function decodeAffix(raw: string, resolved: Resolved): string {
  let result = "";
  let quote = false;
  for (let index = 0; index < raw.length; index += 1) {
    const character = raw.charAt(index);
    if (character === "'") {
      if (raw.charAt(index + 1) === "'") {
        result += "'";
        index += 1;
      } else quote = !quote;
    } else if (quote) result += character;
    else if (character === CURRENCY_SIGN) {
      const double = raw.charAt(index + 1) === CURRENCY_SIGN;
      result += double ? resolved.text.internationalCurrencySymbol : resolved.text.currencySymbol;
      if (double) index += 1;
    } else if (character === "%") result += resolved.text.percentSymbol;
    else if (character === PER_MILL_SIGN) result += resolved.text.perMillSymbol;
    else result += character;
  }
  return result;
}

interface Half {
  prefix: string;
  suffix: string;
  body: string;
}

function splitHalf(pattern: string): Half {
  const first = pattern.search(NUMBER_BODY);
  if (first < 0) return { prefix: pattern, suffix: "", body: "" };
  let last = first;
  for (let index = first; index < pattern.length; index += 1)
    if (NUMBER_BODY.test(pattern.charAt(index))) last = index;
  const exponent = EXPONENT.exec(pattern.slice(last + 1));
  const end = exponent?.index === 0 ? last + 1 + exponent[0].length : last + 1;
  return {
    prefix: pattern.slice(0, first),
    body: pattern.slice(first, end),
    suffix: pattern.slice(end),
  };
}

function count(text: string, character: string): number {
  return Array.from(text).filter((item) => item === character).length;
}

function applyBody(state: NumberState, body: string): void {
  const [integer = "", fraction = ""] = body.replace(EXPONENT, "").split(".");
  const groups = integer.split(",");
  state.grouping = groups.length > 1;
  if (state.grouping) {
    state.groupingSize = groups.at(-1)?.length;
    state.secondaryGroupingSize =
      groups.length > MINIMUM_GROUPS_FOR_SECONDARY
        ? groups.at(-SECOND_LAST)?.length
        : state.groupingSize;
  }
  state.minimumInteger = count(integer, "0");
  state.minimumFraction = count(fraction, "0");
  state.maximumFraction = fraction.length;
  state.alwaysDecimal = body.includes(".") && fraction.length === 0;
}

/** Applies an ICU pattern: digit counts, grouping, style and affixes. */
export function applyPattern(state: NumberState, pattern: string, identifier: string): void {
  const [positivePattern = "", negativePattern] = pattern.split(";");
  const positive = splitHalf(positivePattern);
  const scientific = EXPONENT.test(positive.body);
  const currency =
    positive.prefix.includes(CURRENCY_SIGN) || positive.suffix.includes(CURRENCY_SIGN);
  const percent = positive.prefix.includes("%") || positive.suffix.includes("%");
  applyStyle(
    state,
    scientific
      ? Style.Scientific
      : currency
        ? Style.Currency
        : percent
          ? Style.Percent
          : Style.Decimal,
  );
  applyBody(state, positive.body);
  const resolved = resolve(state, identifier);
  const prefix = decodeAffix(positive.prefix, resolved);
  const suffix = decodeAffix(positive.suffix, resolved);
  state.text.set("positivePrefix", prefix);
  state.text.set("positiveSuffix", suffix);
  if (negativePattern === undefined) {
    state.text.set("negativePrefix", resolved.text.minusSign + prefix);
    state.text.set("negativeSuffix", suffix);
  } else {
    const negative = splitHalf(negativePattern);
    state.text.set("negativePrefix", decodeAffix(negative.prefix, resolved));
    state.text.set("negativeSuffix", decodeAffix(negative.suffix, resolved));
  }
}
