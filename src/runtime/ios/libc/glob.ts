import { Fnmatch, fnmatchText } from "./fnmatch";

export const GlobFlag = {
  Append: 0x1,
  DoOffsets: 0x2,
  Error: 0x4,
  Mark: 0x8,
  NoCheck: 0x10,
  NoSort: 0x20,
  AlternateDirectory: 0x40,
  Brace: 0x80,
  MagicChar: 0x100,
  NoMagic: 0x200,
  Quote: 0x400,
  Tilde: 0x800,
  NoEscape: 0x2000,
} as const;
export const GlobResult = { NoSpace: -1, Aborted: -2, NoMatch: -3 } as const;
const MAGIC = /[*?[]/;
const BRACKET_PAIR = "{}";

/** Directory contents and file kinds, from the save file system or from the guest's own callbacks. */
export interface GlobSource {
  /** The names inside a directory, or the errno that stopped the listing. */
  list(directory: string): Promise<readonly string[] | number>;
  /** Whether the path names a directory; undefined when it does not exist. */
  isDirectory(path: string): Promise<boolean | undefined>;
}
export interface GlobRequest {
  readonly flags: number;
  readonly home: string;
  readonly source: GlobSource;
  /** Reports an unreadable directory; true aborts the whole search. */
  readonly failed: (path: string, errno: number) => Promise<boolean>;
}
export interface GlobOutcome {
  readonly paths: string[];
  readonly status: number;
  readonly magic: boolean;
}

/** Splits `a{b,c}d` into its alternatives, honouring nesting and backslash escapes. */
export function expandBraces(pattern: string, escapes: boolean): string[] {
  let depth = 0,
    open = -1;
  for (let at = 0; at < pattern.length; at++) {
    const c = pattern.charAt(at);
    if (escapes && c === "\\") at++;
    else if (c === "{" && pattern.startsWith(BRACKET_PAIR, at)) at++;
    else if (c === "{") {
      if (!depth) open = at;
      depth++;
    } else if (c === "}" && depth) {
      depth--;
      if (!depth) return alternatives(pattern, open, at, escapes);
    }
  }
  return [pattern];
}

function alternatives(pattern: string, open: number, close: number, escapes: boolean): string[] {
  const parts: string[] = [];
  let depth = 0,
    from = open + 1;
  for (let at = open + 1; at < close; at++) {
    const c = pattern.charAt(at);
    if (escapes && c === "\\") at++;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "," && !depth) {
      parts.push(pattern.slice(from, at));
      from = at + 1;
    }
  }
  parts.push(pattern.slice(from, close));
  const [head, tail] = [pattern.slice(0, open), pattern.slice(close + 1)];
  return parts.flatMap((part) => expandBraces(head + part + tail, escapes));
}

const hasMagic = (segment: string, escapes: boolean): boolean =>
  MAGIC.test(escapes ? segment.replace(/\\./g, "") : segment);
const unescape = (segment: string, escapes: boolean): string =>
  escapes ? segment.replace(/\\(.)/g, "$1") : segment;
function join(prefix: string, name: string): string {
  if (!prefix) return name;
  return prefix.endsWith("/") ? prefix + name : `${prefix}/${name}`;
}

function withHome(pattern: string, request: GlobRequest): string {
  if (!(request.flags & GlobFlag.Tilde) || !pattern.startsWith("~")) return pattern;
  const slash = pattern.indexOf("/");
  const user = slash < 0 ? pattern.slice(1) : pattern.slice(1, slash);
  if (user) return pattern;
  const rest = slash < 0 ? "" : pattern.slice(slash);
  return request.home.replace(/\/+$/, "") + rest || "/";
}

async function matches(pattern: string, request: GlobRequest): Promise<string[] | undefined> {
  const escapes = !(request.flags & GlobFlag.NoEscape);
  const text = withHome(pattern, request);
  const segments = text.split("/");
  let current = text.startsWith("/") ? ["/"] : [""];
  const trailing = text.length > 1 && text.endsWith("/");
  for (const segment of segments.filter(Boolean)) {
    const next: string[] = [];
    for (const prefix of current) {
      if (!hasMagic(segment, escapes)) {
        next.push(join(prefix, unescape(segment, escapes)));
        continue;
      }
      const names = await request.source.list(prefix || ".");
      if (typeof names === "number") {
        if ((await request.failed(prefix || ".", names)) || request.flags & GlobFlag.Error)
          return undefined;
        continue;
      }
      const flags = Fnmatch.Period | (escapes ? 0 : Fnmatch.NoEscape);
      for (const name of names)
        if (!fnmatchText(segment, name, flags)) next.push(join(prefix, name));
    }
    current = next;
  }
  const found: string[] = [];
  for (const path of current) {
    const directory = await request.source.isDirectory(path);
    if (directory === undefined || (trailing && !directory)) continue;
    const mark = directory && (trailing || request.flags & GlobFlag.Mark) && !path.endsWith("/");
    found.push(mark ? `${path}/` : path);
  }
  return found;
}

const byBytes = (left: string, right: string): number => {
  const [a, b] = [new TextEncoder().encode(left), new TextEncoder().encode(right)];
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return a.length - b.length;
};

/** Expands one pattern the way BSD glob does: braces first, then each path segment in turn. */
export async function globPaths(pattern: string, request: GlobRequest): Promise<GlobOutcome> {
  const escapes = !(request.flags & GlobFlag.NoEscape);
  const alternativesList =
    request.flags & GlobFlag.Brace ? expandBraces(pattern, escapes) : [pattern];
  const paths: string[] = [];
  for (const alternative of alternativesList) {
    const found = await matches(alternative, request);
    if (!found) return { paths: [], status: GlobResult.Aborted, magic: false };
    paths.push(...(request.flags & GlobFlag.NoSort ? found : found.sort(byBytes)));
  }
  const magic = alternativesList.some((item) => hasMagic(item, escapes));
  if (paths.length) return { paths, status: 0, magic };
  const keep = request.flags & GlobFlag.NoCheck || (request.flags & GlobFlag.NoMagic && !magic);
  return keep
    ? { paths: [pattern], status: 0, magic }
    : { paths, status: GlobResult.NoMatch, magic };
}
