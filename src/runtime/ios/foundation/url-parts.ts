/** CFURLComponentType. */
export const UrlComponent = {
  Scheme: 1,
  NetLocation: 2,
  Path: 3,
  ResourceSpecifier: 4,
  User: 5,
  Password: 6,
  UserInfo: 7,
  Host: 8,
  Port: 9,
  ParameterString: 10,
  Query: 11,
  Fragment: 12,
} as const;
const URL_TEXT =
  /^(?:(?<scheme>[a-z][\w+.-]*):)?(?:\/\/(?<authority>[^/?#]*))?(?<path>[^;?#]*)(?<rest>.*)$/isu;
/** The host writes file URLs without escaping the semicolons in names. */
const FILE_TEXT = /^(?<scheme>file):(?:\/\/(?<authority>[^/?#]*))?(?<path>[^?#]*)(?<rest>.*)$/isu;
const FILE_URL = /^file:/iu;
const OPAQUE = /^[a-z][\w+.-]*:(?!\/)/iu;
const REST = /^(?:;(?<parameters>[^?#]*))?(?:\?(?<query>[^#]*))?(?:#(?<fragment>.*))?$/su;
const AUTHORITY =
  /^(?:(?<user>[^:@]*)(?::(?<password>[^@]*))?@)?(?<host>\[[^\]]*\]|[^:]*)(?::(?<port>\d*))?$/u;
const AUTHORITY_MARK = "//";
const SCHEME_MARK = ":";

/** The bytes of one component, and those with the separators around it. */
export interface UrlRange {
  readonly start: number;
  readonly end: number;
  readonly outerStart: number;
  readonly outerEnd: number;
  readonly present: boolean;
}
type Ranges = Map<number, UrlRange>;

/** Records the ranges of the parts of a URL while walking through its text. */
class Walk {
  readonly ranges: Ranges = new Map();
  constructor(private readonly text: string) {}
  /** An empty part counts as absent: only the place it would be inserted at is known. */
  add(component: number, start: number, part: string | undefined, before = 0, after = 0): number {
    const end = start + (part?.length ?? 0),
      present = Boolean(part);
    this.ranges.set(component, {
      start,
      end,
      present,
      outerStart: present ? start - before : start,
      outerEnd: present ? Math.min(end + after, this.text.length) : start,
    });
    return end;
  }
}

function walkAuthority(
  walk: Walk,
  start: number,
  text: string,
  { before, after }: { readonly before: number; readonly after: number },
): void {
  const groups = AUTHORITY.exec(text)?.groups ?? {};
  const { user, password, host, port } = groups;
  const info = text.slice(0, Math.max(0, text.lastIndexOf("@")));
  const end = start + text.length;
  walk.add(UrlComponent.User, start, user, before, 1);
  const passwordStart = start + (user?.length ?? 0) + (password === undefined ? 0 : 1);
  walk.add(UrlComponent.Password, passwordStart, password, 1, 1);
  walk.add(UrlComponent.UserInfo, start, info, before, 1);
  const hostStart = info ? start + info.length + 1 : start;
  const hostEnd = walk.add(UrlComponent.Host, hostStart, host, info ? 1 : before, port ? 1 : after);
  walk.add(UrlComponent.Port, port ? hostEnd + 1 : end, port, 1, after);
}

/** Whether the URL has the hierarchical form, unlike "mailto:name". */
export function isDecomposable(url: string): boolean {
  return !OPAQUE.test(url);
}

/** The ranges of the components RFC 1808 divides a URL into. */
export function urlRanges(url: string): Ranges {
  const walk = new Walk(url);
  const {
    scheme,
    authority,
    path = "",
    rest = "",
  } = (FILE_URL.test(url) ? FILE_TEXT : URL_TEXT).exec(url)?.groups ?? {};
  const schemeMark = scheme === undefined ? 0 : SCHEME_MARK.length;
  const before = schemeMark + (authority === undefined ? 0 : AUTHORITY_MARK.length);
  let at = walk.add(UrlComponent.Scheme, 0, scheme, 0, before);
  if (!isDecomposable(url)) {
    walk.add(UrlComponent.ResourceSpecifier, at + schemeMark, url.slice(at + schemeMark), 1);
    return walk.ranges;
  }
  at += before;
  const net = authority ?? "",
    around = { before, after: path ? 0 : 1 };
  walk.add(UrlComponent.NetLocation, at, net, before, around.after);
  walkAuthority(walk, at, net, around);
  at = walk.add(UrlComponent.Path, at + net.length, path, 0, 1);
  walk.add(UrlComponent.ResourceSpecifier, rest ? at + 1 : at, rest.slice(1), 1);
  const { parameters, query, fragment } = REST.exec(rest)?.groups ?? {};
  for (const [component, part] of [
    [UrlComponent.ParameterString, parameters],
    [UrlComponent.Query, query],
    [UrlComponent.Fragment, fragment],
  ] as const)
    at = walk.add(component, part === undefined ? at : at + 1, part, 1, 1);
  return walk.ranges;
}

/** The text of a component with its escapes, or undefined for a URL without one. */
export function urlPart(url: string, component: number): string | undefined {
  const range = urlRanges(url).get(component);
  return range?.present ? url.slice(range.start, range.end) : undefined;
}
