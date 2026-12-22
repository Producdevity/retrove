import { browserName } from "./browser-name";
import { crashMessage, highlights, publicEvents, type LogPart } from "./highlights";
import { issueLink, IssueField, type IssueFields } from "./link";
import { scrub } from "./privacy";
import { readSessionText, textField, type SessionText } from "./session-text";

export interface CrashIssue {
  readonly app: string;
  readonly title: string;
  readonly fields: IssueFields;
  readonly link: string;
  /** The whole cleaned log, for the clipboard. */
  readonly log: string;
  /** The same for every crash of one game build, in one Retrove build, for one reason. */
  readonly key: string;
}
/** An issue holds 65,536 characters; the rest of the form needs some of them. */
const LOG_LIMIT = 60_000;
const NAME_CHARACTERS = 60;
const REASON_CHARACTERS = 80;
const CRASHED = new Set(["failed", "unclean"]);
const PAGE_CLOSED = "the browser closed the page";

function clip(text: string, limit: number): string {
  const characters = Array.from(text);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : text;
}
function shortReason(session: SessionText): string {
  const message = crashMessage(session);
  if (!message || session.state !== "failed") return PAGE_CLOSED;
  const symbol = /\[([^\s\]]+)\]$/u.exec(message)?.[1];
  return clip(scrub(symbol ? `missing ${symbol}` : message), REASON_CHARACTERS);
}
function readFields({ app, metadata, events, executable }: SessionText): IssueFields {
  // Reports from before the header had these name them when the package opens.
  const opened = events.find((event) => textField(event.details, "bundleId"))?.details ?? "",
    read = (key: string) => textField(metadata, key) ?? textField(opened, key),
    userAgent = textField(metadata, "browser");
  const browser =
    textField(metadata, "system") ??
    (userAgent ? browserName({ userAgent, touchPoints: 0, installed: false }) : undefined);
  return {
    [IssueField.Game]: scrub(app),
    [IssueField.Version]: read("version"),
    [IssueField.Bundle]: read("bundleId"),
    [IssueField.Sha256]: executable,
    [IssueField.Build]: textField(metadata, "build")?.replace("retrove-", ""),
    [IssueField.Browser]: browser,
  };
}
const LABELS: readonly (readonly [IssueField, string])[] = [
  [IssueField.Game, "Game"],
  [IssueField.Version, "Version"],
  [IssueField.Bundle, "Bundle ID"],
  [IssueField.Sha256, "SHA-256 of the executable"],
  [IssueField.Build, "Retrove build"],
  [IssueField.Browser, "Browser and device"],
];
/** Everything in one text, so it also works pasted into an empty issue. */
function fullLog(session: SessionText, fields: IssueFields, parts: readonly LogPart[]): string {
  const printed = session.events.length - publicEvents(session).length;
  const summary = [
    LABELS.flatMap(([id, label]) => (fields[id] ? [`${label}: ${fields[id]}`] : [])).join("\n"),
    ...parts.map((part) => `${part.title}\n${part.lines.join("\n")}`),
  ].join("\n\n");
  const events = publicEvents(session).map(({ time, level, area, message, details }) =>
    `+${time} ${level} [${area}] ${message}\n${details}`.trim(),
  );
  const rest = [
    printed
      ? `Everything Retrove logged, without ${printed} ${printed === 1 ? "line" : "lines"} the game printed`
      : "Everything Retrove logged",
    ...events,
    ...(session.snapshot ? ["\nLast snapshot", session.snapshot] : []),
  ].join("\n");
  const text = `${summary}\n\n${scrub(rest)}`.replaceAll("```", "'''");
  if (text.length <= LOG_LIMIT) return text;
  return `${text.slice(0, LOG_LIMIT).replace(/\p{Surrogate}$/u, "")}\n[Cut here: an issue on GitHub cannot hold more]`;
}
/** Addresses and counters change between runs of the same crash. */
const settled = (reason: string): string =>
  reason.replace(/0x[\da-f]+/giu, "0x").replace(/\d+/gu, "#");

/** Turns a stored runtime report into a public issue, or nothing if it holds no session. */
export function crashIssue(report: string): CrashIssue | undefined {
  const session = readSessionText(report);
  if (!session) return undefined;
  const fields = readFields(session),
    parts = highlights(session),
    name = [clip(session.app, NAME_CHARACTERS), fields.version].filter(Boolean).join(" "),
    crashed = CRASHED.has(session.state),
    title = crashed ? `Crash: ${name}, ${shortReason(session)}` : `Problem: ${name}`;
  return {
    app: session.app,
    title: scrub(title),
    fields,
    link: issueLink(scrub(title), fields, parts),
    log: fullLog(session, fields, parts),
    key: [
      fields.bundle ?? session.app,
      fields.sha256 ?? fields.version ?? "",
      fields.build ?? "",
      crashed ? settled((session.state === "failed" && crashMessage(session)) || PAGE_CLOSED) : "",
    ].join("|"),
  };
}
