import { LocaleKey } from "./locale-components";

type Marks = readonly [begin: string, end: string, innerBegin: string, innerEnd: string];
const DEFAULT_MARKS: Marks = ["“", "”", "‘", "’"];
const LOW_HIGH: Marks = ["„", "“", "‚", "‘"];
const GUILLEMETS: Marks = ["«", "»", "“", "”"];
const RIGHT_RIGHT: Marks = ["”", "”", "’", "’"];
const CORNERS: Marks = ["「", "」", "『", "』"];
const LOW_GUILLEMETS: Marks = ["„", "”", "«", "»"];
const GUILLEMETS_LOW: Marks = ["«", "»", "„", "“"];
/** CLDR quotation delimiters of the languages that differ from the CLDR root. */
const MARKS: Readonly<Record<string, Marks>> = {
  ar: ["”", "“", "’", "‘"],
  ca: GUILLEMETS,
  cs: LOW_HIGH,
  de: LOW_HIGH,
  el: GUILLEMETS,
  fi: RIGHT_RIGHT,
  fr: ["«", "»", "«", "»"],
  "fr-CA": ["«", "»", "”", "“"],
  "fr-CH": ["«", "»", "‹", "›"],
  he: RIGHT_RIGHT,
  hr: LOW_HIGH,
  hu: ["„", "”", "»", "«"],
  it: GUILLEMETS,
  ja: CORNERS,
  nb: ["«", "»", "‘", "’"],
  nl: ["‘", "’", "‘", "’"],
  pl: LOW_GUILLEMETS,
  "pt-PT": GUILLEMETS,
  ro: LOW_GUILLEMETS,
  ru: GUILLEMETS_LOW,
  sk: LOW_HIGH,
  sv: RIGHT_RIGHT,
  uk: GUILLEMETS_LOW,
  "zh-Hant": CORNERS,
};
const KEYS: readonly string[] = [
  LocaleKey.QuotationBeginDelimiter,
  LocaleKey.QuotationEndDelimiter,
  LocaleKey.AlternateQuotationBeginDelimiter,
  LocaleKey.AlternateQuotationEndDelimiter,
];

/** The quotation mark a delimiter key names, or undefined for any other key. */
export function quotationMark(tag: string, key: string): string | undefined {
  const index = KEYS.indexOf(key);
  if (index < 0) return undefined;
  const { language, script, region } = new Intl.Locale(tag).maximize();
  const marks =
    MARKS[`${language}-${region ?? ""}`] ??
    MARKS[`${language}-${script ?? ""}`] ??
    MARKS[language] ??
    DEFAULT_MARKS;
  return marks[index];
}
