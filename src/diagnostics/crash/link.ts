import type { LogPart } from "./highlights";

const NEW_ISSUE = "https://github.com/Producdevity/retrove/issues/new";
export const TEMPLATE = "crash.yml";
/** The ids of the fields in .github/ISSUE_TEMPLATE/crash.yml, which fill in from the address. */
export const IssueField = {
  Game: "game",
  Version: "version",
  Bundle: "bundle",
  Sha256: "sha256",
  Build: "build",
  Browser: "browser",
  Happened: "happened",
  Log: "log",
} as const;
export type IssueField = (typeof IssueField)[keyof typeof IssueField];
export type IssueFields = Readonly<Partial<Record<IssueField, string | undefined>>>;

const LOGIN = "https://github.com/login?return_to=";
/**
 * GitHub refuses addresses over 8195 characters. Signed-out players first go through a login
 * address that encodes this one again; past about 7710 characters GitHub forgets the report, so
 * that is the length to keep within.
 */
export const LOGIN_LIMIT = 7500;
const ESCAPED_LENGTH = 3;
const FIELD_LIMIT = 500;
const ELLIPSIS = "…";
const SHORTENED = "[Shortened to fit in the link]";

/** Percent-encodes a value, but leaves what a query may hold as it is to save room. */
function encode(value: string): string {
  return encodeURIComponent(value)
    .replace(/%20/gu, "+")
    .replace(/%3A/gu, ":")
    .replace(/%2F/gu, "/")
    .replace(/%2C/gu, ",")
    .replaceAll("'", "%27");
}
/** How long an address part gets once GitHub has encoded it again for its login page. */
function encodedAgain(part: string): number {
  const escaped = part.match(/[^\w.~-]/gu)?.length ?? 0;
  return part.length + escaped * (ESCAPED_LENGTH - 1);
}
export function loginLength(address: string): number {
  return LOGIN.length + encodedAgain(address);
}
const cost = (text: string): number => encodedAgain(encode(text));

/** Cuts a text to an encoded length without splitting a character. */
function fit(text: string, limit: number): string {
  if (cost(text) <= limit) return text;
  let room = limit - cost(ELLIPSIS),
    kept = "";
  for (const character of text) {
    room -= cost(character);
    if (room < 0) break;
    kept += character;
  }
  return kept ? kept + ELLIPSIS : "";
}
function cutNote(count: number, keep: LogPart["keep"]): string {
  return `${ELLIPSIS} ${count} ${keep === "end" ? "earlier" : "more"} cut`;
}
/** As many whole lines as fit, from the end that matters, with a note where the rest was. */
function fitLines({ lines, keep }: LogPart, limit: number): string[] {
  const total = lines.reduce((sum, line) => sum + cost(`${line}\n`), 0);
  if (total <= limit) return [...lines];
  let room = limit - cost(`${cutNote(lines.length, keep)}\n`);
  const kept: string[] = [];
  for (const line of keep === "end" ? lines.toReversed() : lines) {
    const next = kept.length ? line : fit(line, room - cost("\n"));
    room -= cost(`${next}\n`);
    if (!next || room < 0) break;
    kept.push(next);
  }
  if (!kept.length) return [];
  const cut = lines.length - kept.length;
  if (keep === "end") kept.reverse();
  if (!cut) return kept;
  return keep === "end" ? [cutNote(cut, keep), ...kept] : [...kept, cutNote(cut, keep)];
}
/** The log parts that fit, in order; says so when something had to go. */
export function fitLog(parts: readonly LogPart[], limit: number): string {
  let room = limit - cost(`\n\n${SHORTENED}`),
    shortened = false;
  const blocks: string[] = [];
  for (const part of parts) {
    const heading = `${blocks.length ? "\n\n" : ""}${part.title}\n`,
      lines = fitLines(part, room - cost(heading));
    if (lines.length !== part.lines.length || lines.some((line, at) => line !== part.lines[at]))
      shortened = true;
    if (!lines.length) continue;
    const block = `${heading}${lines.join("\n")}`;
    room -= cost(block);
    blocks.push(block);
  }
  return blocks.join("") + (shortened ? `\n\n${SHORTENED}` : "");
}

/** A new-issue address with the form filled in and as much of the log as GitHub accepts. */
export function issueLink(title: string, fields: IssueFields, parts: readonly LogPart[]): string {
  const query = [`template=${TEMPLATE}`, `title=${encode(fit(title, FIELD_LIMIT))}`];
  for (const [id, value] of Object.entries(fields))
    if (value) query.push(`${id}=${encode(fit(value, FIELD_LIMIT))}`);
  const start = `${NEW_ISSUE}?${query.join("&")}&${IssueField.Log}=`;
  return start + encode(fitLog(parts, LOGIN_LIMIT - loginLength(start)));
}
