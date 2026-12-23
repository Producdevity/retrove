/** The dirent types a listing tells apart. */
const FileType = { Directory: 4, File: 8, Link: 10 } as const;
const TYPES: Readonly<Record<string, number>> = {
  d: FileType.Directory,
  l: FileType.Link,
  "-": FileType.File,
};
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const UNIX =
  /^([dl-])([r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-])[+@.]?\s+\d+\s+(\S+)\s+(?:(\S+)\s+)?(\d+)\s+([a-z]{3})\s+(\d{1,2})\s+(?:(\d{1,2}):(\d{2})|(\d{4}))\s(.+)$/iu;
const DOS = /^(\d{2})-(\d{2})-(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})\s*([ap]m)?\s+(<dir>|\d+)\s+(.+)$/iu;
const LINK = " -> ";
const PERMISSION_BITS = 9;
/** The bits of setuid, setgid and sticky by the place that shows each. */
const SPECIAL_BITS: Readonly<Record<number, number>> = { 2: 0o4000, 5: 0o2000, 8: 0o1000 };
const HOURS = 12;
const DAY = 86_400_000;
const CENTURY = 100;
const FIRST_CENTURY = 1900;
/** Two-digit years below this one are after 2000. */
const PIVOT = 70;
const NEW_LINE = 10;
const names = new TextDecoder("macintosh");

export interface Listing {
  readonly name: string;
  readonly type: number;
  readonly size: number;
  readonly modified: Date;
  readonly mode?: number;
  readonly owner?: string;
  readonly group?: string;
  readonly link?: string;
}

function permissions(text: string): number {
  let mode = 0;
  for (let place = 0; place < PERMISSION_BITS; place++) {
    const character = text.charAt(place);
    if (!"-ST".includes(character)) mode |= 1 << (PERMISSION_BITS - 1 - place);
    if (/[st]/iu.test(character)) mode |= SPECIAL_BITS[place] ?? 0;
  }
  return mode;
}
function unixEntry(line: string, now: number): Listing | undefined {
  const match = UNIX.exec(line);
  if (!match) return undefined;
  const [, kind = "", bits = "", owner = "", group, size, month = "", day] = match,
    [hour = "0", minute = "0", stated, text = ""] = match.slice(DATE_GROUPS);
  const index = MONTHS.indexOf(month.toLowerCase());
  if (index < 0) return undefined;
  const at = (year: number) => Date.UTC(year, index, Number(day), Number(hour), Number(minute));
  let modified = at(Number(stated ?? new Date(now).getUTCFullYear()));
  // A time stands for the last twelve months; servers may be up to a day ahead.
  if (!stated && modified > now + DAY) modified = at(new Date(now).getUTCFullYear() - 1);
  const arrow = kind === "l" ? text.indexOf(LINK) : -1;
  return {
    name: arrow < 0 ? text : text.slice(0, arrow),
    ...(arrow < 0 ? {} : { link: text.slice(arrow + LINK.length) }),
    type: TYPES[kind] ?? FileType.File,
    size: Number(size),
    modified: new Date(modified),
    mode: permissions(bits),
    owner,
    ...(group ? { group } : {}),
  };
}
/** Where the time or year and the name begin among the groups of a Unix line. */
const DATE_GROUPS = 8;

function dosEntry(line: string): Listing | undefined {
  const match = DOS.exec(line);
  if (!match) return undefined;
  const [, month, day, shortYear, hour, minute, half, size = "", name = ""] = match;
  let year = Number(shortYear);
  if (year < PIVOT) year += CENTURY;
  if (year < FIRST_CENTURY) year += FIRST_CENTURY;
  const hours = half ? (Number(hour) % HOURS) + (/p/iu.test(half) ? HOURS : 0) : Number(hour);
  const directory = size.startsWith("<");
  return {
    name,
    type: directory ? FileType.Directory : FileType.File,
    size: directory ? 0 : Number(size),
    modified: new Date(Date.UTC(year, Number(month) - 1, Number(day), hours, Number(minute))),
  };
}

/** The first line of an FTP directory listing: its length, and its entry when it has one. */
export function parseListing(
  bytes: Uint8Array,
  now: number,
): { readonly consumed: number; readonly entry: Listing | undefined } {
  const end = bytes.indexOf(NEW_LINE);
  if (end < 0) return { consumed: 0, entry: undefined };
  const line = names.decode(bytes.subarray(0, end)).replace(/\r$/u, "");
  return { consumed: end + 1, entry: unixEntry(line, now) ?? dosEntry(line) };
}
