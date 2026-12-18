import { resolve, type Resolved } from "./resolve";
import { Style, type NumberState } from "./state";

const PERCENT_MULTIPLIER = 100;
const DECIMAL_RADIX = 10;
const PERCENT_EXPONENT = 2;
const DIGIT = /^\p{Nd}$/u;

export interface Parsed {
  value: number;
  /** Characters consumed from the start position. */
  consumed: number;
}

function digitValue(character: string): number | undefined {
  if (!DIGIT.test(character)) return undefined;
  let codePoint = character.codePointAt(0) ?? 0;
  let offset = 0;
  while (
    DIGIT.test(String.fromCodePoint(codePoint - 1)) &&
    offset < DECIMAL_RADIX * DECIMAL_RADIX
  ) {
    codePoint -= 1;
    offset += 1;
  }
  return offset % DECIMAL_RADIX;
}

interface Scan {
  literal: string;
  end: number;
}

/** Reads digits, separators and an exponent starting at `at`; undefined when there is no number. */
function scanNumber(
  text: string,
  at: number,
  state: NumberState,
  resolved: Resolved,
): Scan | undefined {
  const currency = state.style === Style.Currency;
  const decimal = resolved.text[currency ? "currencyDecimalSeparator" : "decimalSeparator"];
  const group = resolved.text[currency ? "currencyGroupingSeparator" : "groupingSeparator"];
  const characters = Array.from(text.slice(at));
  let literal = "",
    cursor = 0,
    digits = 0,
    seenDecimal = false;
  const charAt = (index: number): string => characters[index] ?? "";
  while (cursor < characters.length) {
    const character = charAt(cursor);
    const digit = digitValue(character);
    if (digit !== undefined) {
      literal += String(digit);
      digits += 1;
      cursor += 1;
    } else if (
      !seenDecimal &&
      state.allowsFloats &&
      decimal &&
      characters.slice(cursor, cursor + Array.from(decimal).length).join("") === decimal
    ) {
      literal += ".";
      seenDecimal = true;
      cursor += Array.from(decimal).length;
    } else if (
      !seenDecimal &&
      group &&
      digits > 0 &&
      characters.slice(cursor, cursor + Array.from(group).length).join("") === group &&
      digitValue(charAt(cursor + Array.from(group).length)) !== undefined
    ) {
      cursor += Array.from(group).length;
    } else break;
  }
  if (digits === 0) return undefined;
  const exponent = resolved.text.exponentSymbol;
  const rest = characters.slice(cursor).join("");
  if (exponent && state.style === Style.Scientific && rest.startsWith(exponent)) {
    const match = /^[-+−]?\p{Nd}+/u.exec(rest.slice(exponent.length));
    if (match) {
      const value = Array.from(match[0])
        .map((c) => (c === "−" ? "-" : (digitValue(c)?.toString() ?? c)))
        .join("");
      literal += `e${value}`;
      cursor += Array.from(exponent).length + Array.from(match[0]).length;
    }
  }
  return { literal, end: at + characters.slice(0, cursor).join("").length };
}

function withMultiplier(literal: string, state: NumberState): number {
  const multiplier = state.multiplier ?? (state.style === Style.Percent ? PERCENT_MULTIPLIER : 1);
  const [mantissa = "0", exponent = "0"] = literal.split("e");
  if (multiplier === PERCENT_MULTIPLIER)
    return Number(`${mantissa}e${Number(exponent) - PERCENT_EXPONENT}`);
  return Number(literal) / multiplier;
}

/** Parses the number at `start` with the formatter's affixes and separators. */
export function parseNumber(
  state: NumberState,
  text: string,
  start: number,
  identifier: string,
): Parsed | undefined {
  const resolved = resolve(state, identifier);
  const { text: symbols } = resolved;
  const candidates = [
    { negative: true, prefix: symbols.negativePrefix, suffix: symbols.negativeSuffix },
    { negative: false, prefix: symbols.positivePrefix, suffix: symbols.positiveSuffix },
  ].sort((left, right) => right.prefix.length - left.prefix.length);
  for (const candidate of candidates) {
    if (!text.startsWith(candidate.prefix, start)) continue;
    const at = start + candidate.prefix.length;
    const special = [
      [symbols.notANumberSymbol, NaN],
      [
        candidate.negative ? symbols.negativeInfinitySymbol : symbols.positiveInfinitySymbol,
        candidate.negative ? -Infinity : Infinity,
      ],
    ] as const;
    const named = special.find(([symbol]) => symbol && text.startsWith(symbol, at));
    const scan = named
      ? { literal: "", end: at + (named[0]?.length ?? 0) }
      : scanNumber(text, at, state, resolved);
    if (!scan) continue;
    const suffixed = text.startsWith(candidate.suffix, scan.end);
    if (!suffixed && !state.lenient) continue;
    const end = scan.end + (suffixed ? candidate.suffix.length : 0);
    const magnitude = named ? Math.abs(named[1]) : withMultiplier(scan.literal, state);
    const value =
      named && Number.isNaN(named[1])
        ? NaN
        : candidate.negative && !named
          ? -magnitude
          : named
            ? named[1]
            : magnitude;
    return { value, consumed: end - start };
  }
  return undefined;
}
