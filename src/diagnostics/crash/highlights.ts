import { scrub } from "./privacy";
import {
  listField,
  SESSION_AREA,
  textField,
  type LogEvent,
  type SessionText,
} from "./session-text";

/** One part of the short log, in the order it should survive a cut. */
export interface LogPart {
  readonly title: string;
  readonly lines: readonly string[];
  /** Steps lead up to the crash, so their end matters more than their start. */
  readonly keep: "start" | "end";
}
/** What the game printed can be anything, from its script to a login, so it never goes along. */
const PRIVATE_AREAS = new Set(["guest-output"]);
/** Their details only point to a list the report has further down. */
const LIST_AREAS = new Set(["linker", "coverage"]);
const RECENT_STEPS = 14;
const DETAIL_CHARACTERS = 160;
const STACK_LINE = /^\s*(?:at .+|.*@.+:\d+:\d+)$/u;
const FRAME =
  /"address": "(0x[\da-f]+)"(?:,\s*"symbol": \{\s*"name": "((?:[^"\\]|\\.)*)",\s*"offset": (\d+))?/gu;

export function isProblem(event: LogEvent): boolean {
  return event.level === "ERROR" || event.level === "FATAL";
}
export function publicEvents(session: SessionText): LogEvent[] {
  return session.events.filter((event) => !PRIVATE_AREAS.has(event.area));
}
/** The error that ended the session: the runtime's own words, with the missing symbol if any. */
export function crashMessage(session: SessionText): string | undefined {
  const problems = publicEvents(session).filter(isProblem);
  return (
    problems.findLast((event) => event.area === SESSION_AREA)?.message ?? problems.at(-1)?.message
  );
}
function faultDetails(session: SessionText): string {
  return (
    publicEvents(session).findLast((event) => isProblem(event) && event.details)?.details ??
    session.snapshot
  );
}
function errorLines(session: SessionText, details: string): string[] {
  const { snapshot } = session,
    read = (key: string) => textField(details, key) ?? textField(snapshot, key);
  const registers = ["pc", "lr"].flatMap((name) => {
    const value = read(name);
    return value ? [`${name} ${value}`] : [];
  });
  const phase = read("phase"),
    selector = textField(snapshot, "lastSelector"),
    active = listField(snapshot, "activeImports");
  return [
    crashMessage(session) ??
      (session.state === "unclean"
        ? "The browser closed the page while the app was running."
        : "No error recorded."),
    ...(phase ? [`During: ${phase}`] : []),
    ...(registers.length ? [`At: ${registers.join(", ")}`] : []),
    ...(active.length ? [`Inside: ${active.join(", ")}`] : []),
    ...(selector ? [`Last method: ${selector}`] : []),
  ];
}
function stackLines(details: string): string[] {
  const start = details.indexOf('"guestStack"'),
    end = details.indexOf('"imageCode"', start);
  const frames =
    start === -1 ? [] : [...details.slice(start, end === -1 ? undefined : end).matchAll(FRAME)];
  if (frames.length)
    return frames.map(([, address = "", name, offset]) =>
      name ? `${address} ${name}+${offset ?? 0}` : address,
    );
  return details
    .split("\n")
    .filter((line) => STACK_LINE.test(line))
    .map((line) => line.trim());
}
function step(event: LogEvent): string {
  const details =
    event.level === "INFO" || LIST_AREAS.has(event.area) || !event.details
      ? ""
      : ` ${event.details.replace(/\s+/gu, " ").slice(0, DETAIL_CHARACTERS)}`;
  return `+${event.time} ${event.area}: ${event.message}${isProblem(event) ? "" : details}`;
}
function memoryLines(session: SessionText): string[] {
  const body = /"memoryMB": \{([^}]*)\}/u.exec(session.snapshot)?.[1];
  if (!body) return [];
  return [
    body
      .replace(/["\n]|Bytes/gu, "")
      .replace(/\s+/gu, " ")
      .trim(),
  ];
}

/** The parts of a report that help most, already cleaned, most useful first. */
export function highlights(session: SessionText): LogPart[] {
  const details = faultDetails(session),
    message = crashMessage(session),
    // The error itself already stands at the top.
    steps = publicEvents(session).filter((event) => !message?.startsWith(event.message)),
    missing = [...new Set([...session.missingFunctions, ...session.missingObjc])];
  const parts: LogPart[] = [
    { title: "Error", lines: errorLines(session, details), keep: "start" },
    { title: "Stack", lines: stackLines(details), keep: "start" },
    {
      title: "Last steps",
      lines: steps.slice(-RECENT_STEPS).map(step),
      keep: "end",
    },
    { title: "Last calls", lines: listField(session.snapshot, "recentImports"), keep: "end" },
    {
      title: `Missing APIs referenced by the app (${missing.length})`,
      lines: missing,
      keep: "start",
    },
    { title: "Memory in MB", lines: memoryLines(session), keep: "start" },
  ];
  return parts
    .filter((part) => part.lines.length > 0)
    .map((part) => ({ ...part, lines: part.lines.map((line) => scrub(line)) }));
}
