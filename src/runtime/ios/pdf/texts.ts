const HIGH_MARK = 0xfe;
const LOW_MARK = 0xff;
const UTF8_MARK = "\u00EF\u00BB\u00BF";
const MARK_BYTES = 2;
/** The characters of PDFDocEncoding that are not the ones of Latin 1, after their first codes. */
const RUNS: readonly (readonly [string, string])[] = [
  ["\u0018", "\u02D8\u02C7\u02C6\u02D9\u02DD\u02DB\u02DA\u02DC"],
  [
    "\u0080",
    "\u2022\u2020\u2021\u2026\u2014\u2013\u0192\u2044\u2039\u203A\u2212\u2030\u201E\u201C\u201D\u2018" +
      "\u2019\u201A\u2122\uFB01\uFB02\u0141\u0152\u0160\u0178\u017D\u0131\u0142\u0153\u0161\u017E",
  ],
  ["\u00A0", "\u20AC"],
];
const CHARACTERS: ReadonlyMap<number, string> = new Map(
  RUNS.flatMap(([first, characters]) =>
    Array.from(characters, (character, index) => [first.charCodeAt(0) + index, character] as const),
  ),
);

/** The text of a string outside page contents. */
export function documentText(bytes: Uint8Array): string {
  if (bytes[0] === HIGH_MARK && bytes[1] === LOW_MARK)
    return new TextDecoder("utf-16be").decode(bytes.subarray(MARK_BYTES));
  if (Array.from(UTF8_MARK).every((mark, index) => bytes[index] === mark.charCodeAt(0)))
    return new TextDecoder().decode(bytes);
  return Array.from(bytes, (byte) => CHARACTERS.get(byte) ?? String.fromCharCode(byte)).join("");
}
/** The bytes of a text for a document: Latin letters as they are, the rest as UTF-16. */
export function documentBytes(text: string): Uint8Array {
  const plain = /^[\t\n\r -~\u00A1-\u00AC\u00AE-\u00FF]*$/u.test(text);
  if (plain) return Uint8Array.from(text, (character) => character.charCodeAt(0));
  const bytes = new Uint8Array((text.length + 1) * MARK_BYTES),
    view = new DataView(bytes.buffer);
  bytes.set([HIGH_MARK, LOW_MARK]);
  for (let index = 0; index < text.length; index++)
    view.setUint16((index + 1) * MARK_BYTES, text.charCodeAt(index));
  return bytes;
}

const DATE =
  /^D?:?(?<year>\d{4})(?<month>\d\d)?(?<day>\d\d)?(?<hour>\d\d)?(?<minute>\d\d)?(?<second>\d\d)?(?:(?<sign>[+\-Z])(?<zoneHour>\d\d)?'?(?<zoneMinute>\d\d)?)?/u;
const MINUTES = 60;
const MINUTE = 60_000;
/** The time a date string names; undefined when it is not one. */
export function documentDate(text: string): Date | undefined {
  const fields = DATE.exec(text)?.groups;
  if (!fields) return undefined;
  const part = (name: string, missing: number) =>
    fields[name] === undefined ? missing : Number(fields[name]);
  const local = Date.UTC(
    part("year", 0),
    part("month", 1) - 1,
    part("day", 1),
    part("hour", 0),
    part("minute", 0),
    part("second", 0),
  );
  const offset = part("zoneHour", 0) * MINUTES + part("zoneMinute", 0);
  return new Date(local + (fields.sign === "-" ? offset : -offset) * MINUTE);
}
export function dateText(date: Date): string {
  const digits = date.toISOString().replaceAll(/\D/gu, "");
  return `D:${digits.slice(0, "YYYYMMDDHHmmSS".length)}Z`;
}
