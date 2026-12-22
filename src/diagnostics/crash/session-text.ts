import { UNCLEAN_END } from "../session-store";

export interface LogEvent {
  readonly time: string;
  readonly level: string;
  readonly area: string;
  readonly message: string;
  readonly details: string;
}
export interface SessionText {
  readonly app: string;
  /** "failed", "running" and so on; "unclean" when the page went away while the game ran. */
  readonly state: string;
  readonly executable: string | undefined;
  readonly metadata: string;
  readonly events: readonly LogEvent[];
  readonly snapshot: string;
  readonly missingFunctions: readonly string[];
  readonly missingObjc: readonly string[];
}
export const SESSION_AREA = "session";
/** Logged as the page leaves and returns to the screen. */
export const PageEvent = { Hidden: "Page hidden", Shown: "Page shown" } as const;
const Section = {
  Header: "",
  Metadata: "Environment and input",
  Events: "Events",
  FirstError: "First error",
  Snapshot: "Latest runtime snapshot",
  Linker: "Unresolved imports at load time",
  Coverage: "Unimplemented classes and selectors referenced by the app",
} as const;
type Section = (typeof Section)[keyof typeof Section];

const HEADINGS: ReadonlyMap<string, Section> = new Map(
  Object.values(Section).map((section) => [section, section]),
);
const EVENTS_HEADING = /^Events \(\d+\)$/u;
const EVENT = /^\+([\d.]+s) ([A-Z]+) \[([^\]]*)\] (.*)$/u;
const OMITTED = /^… \d+ (?:characters omitted|earlier event\(s\) omitted)/u;
const field = (name: string, text: string): string | undefined =>
  new RegExp(`^${name}: (.+)$`, "mu").exec(text)?.[1];

function heading(line: string): Section | undefined {
  if (!line) return undefined;
  return EVENTS_HEADING.test(line) ? Section.Events : HEADINGS.get(line);
}
function split(text: string): Map<Section, string[]> {
  const sections = new Map<Section, string[]>([[Section.Header, []]]);
  let current: string[] | undefined = sections.get(Section.Header);
  for (const line of text.split("\n")) {
    const next = heading(line);
    if (next !== undefined && !sections.has(next)) {
      current = [];
      sections.set(next, current);
    } else current?.push(line);
  }
  return sections;
}
function events(lines: readonly string[]): LogEvent[] {
  const found: { time: string; level: string; area: string; message: string; rest: string[] }[] =
    [];
  // Text after a cut belongs to an entry that is gone, so it is dropped up to the next one.
  let open = false;
  for (const line of lines) {
    const match = EVENT.exec(line);
    if (match) {
      const [, time = "", level = "", area = "", message = ""] = match;
      found.push({ time, level, area, message, rest: [] });
      open = true;
    } else if (OMITTED.test(line)) open = false;
    else if (open) found.at(-1)?.rest.push(line);
  }
  return found.map(({ rest, ...event }) => ({ ...event, details: rest.join("\n").trim() }));
}
/** The class list and the selectors under it, without their headings. */
function objcNames(lines: readonly string[]): string[] {
  return lines.flatMap((line) => {
    const classes = /^Classes \(\d+\): (.*)$/u.exec(line)?.[1];
    if (classes !== undefined) return classes.split(", ").filter(Boolean);
    return !line || /^Selectors \(\d+\):$/u.test(line) ? [] : [line];
  });
}

/** Reads a stored runtime report back into its parts. */
export function readSessionText(report: string): SessionText | undefined {
  const unclean = report.startsWith(UNCLEAN_END),
    sections = split(unclean ? report.slice(UNCLEAN_END.length) : report),
    lines = (section: Section): string[] => sections.get(section) ?? [];
  const header = lines(Section.Header).join("\n"),
    app = field("Input", header);
  if (!app) return undefined;
  return {
    app,
    state: unclean ? "unclean" : (/^State: (\S+)/mu.exec(header)?.[1] ?? "unknown"),
    executable: field("Executable SHA-256", header),
    metadata: lines(Section.Metadata).join("\n"),
    events: events(lines(Section.Events)),
    snapshot: lines(Section.Snapshot).join("\n").trim(),
    missingFunctions: lines(Section.Linker).filter(Boolean),
    missingObjc: objcNames(lines(Section.Coverage)),
  };
}

/** The first string stored under a key in pretty-printed JSON, which may be cut short. */
export function textField(json: string, key: string): string | undefined {
  const raw = new RegExp(`"${key}": ("(?:[^"\\\\]|\\\\.)*")`, "u").exec(json)?.[1];
  if (raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}
/** The strings in a top-level list of the snapshot. */
export function listField(json: string, key: string): string[] {
  const body = new RegExp(`^ {2}"${key}": \\[\\n([^\\]]*)`, "mu").exec(json)?.[1] ?? "";
  return [...body.matchAll(/"((?:[^"\\]|\\.)*)"/gu)].map((match) => match[1] ?? "");
}
