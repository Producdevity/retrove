export const LPROJ_SUFFIX = ".lproj";
export const BASE_LOCALIZATION = "Base";
const SUBTAG_SEPARATOR = "-";
const LEGACY_NAMES = new Map([
  ["english", "en"],
  ["french", "fr"],
  ["german", "de"],
  ["italian", "it"],
  ["dutch", "nl"],
  ["spanish", "es"],
  ["japanese", "ja"],
  ["swedish", "sv"],
  ["danish", "da"],
  ["norwegian", "no"],
  ["finnish", "fi"],
  ["portuguese", "pt"],
  ["russian", "ru"],
  ["korean", "ko"],
]);

/** A language code with Apple's legacy English names and underscores normalised, in lower case. */
export function canonicalLanguage(name: string): string {
  const lower = name.toLowerCase().replaceAll("_", SUBTAG_SEPARATOR);
  return LEGACY_NAMES.get(lower) ?? lower;
}

export function lprojLocalizations(entries: readonly string[]): string[] {
  return entries
    .filter((entry) => entry.endsWith(LPROJ_SUFFIX))
    .map((entry) => entry.slice(0, -LPROJ_SUFFIX.length));
}

/** The forms of one language to try: itself, then each shorter prefix of its subtags. */
function fallbacks(language: string): string[] {
  const parts = canonicalLanguage(language).split(SUBTAG_SEPARATOR);
  return parts.map((_, index) => parts.slice(0, parts.length - index).join(SUBTAG_SEPARATOR));
}

/** The bundle localizations that serve the user's languages, best first; the development region when none do. */
export function preferredLocalizations(
  available: readonly string[],
  preferred: readonly string[],
  development: string | undefined,
): string[] {
  const matches: string[] = [];
  for (const language of preferred)
    for (const form of fallbacks(language)) {
      const found = available.find((name) => canonicalLanguage(name) === form);
      if (found !== undefined && !matches.includes(found)) matches.push(found);
    }
  if (matches.length) return matches;
  const region = development === undefined ? undefined : fallbacks(development)[0];
  const fallback = available.find((name) => canonicalLanguage(name) === region);
  if (fallback !== undefined) return [fallback];
  if (development !== undefined) return [development];
  const first = available.find((name) => name !== BASE_LOCALIZATION);
  return first === undefined ? [] : [first];
}

/** Folder names a language may use, as written and with its legacy name, when folders are not listed. */
export function languageForms(language: string): string[] {
  const parts = language.replaceAll("_", SUBTAG_SEPARATOR).split(SUBTAG_SEPARATOR);
  const forms = parts.map((_, index) =>
    parts.slice(0, parts.length - index).join(SUBTAG_SEPARATOR),
  );
  const legacy = [...LEGACY_NAMES]
    .filter(([, code]) => code === canonicalLanguage(parts[0] ?? ""))
    .map(([name]) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`);
  return [...forms, ...legacy];
}
