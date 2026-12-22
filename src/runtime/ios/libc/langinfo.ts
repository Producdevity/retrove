import type { GuestHeap, GuestImport } from "./guest-imports";
import { ABBREVIATION_LENGTH, MONTHS, WEEKDAYS } from "./strftime";

const short = (name: string): string => name.slice(0, ABBREVIATION_LENGTH);
/** The nl_item constants run from CODESET (0) to D_MD_ORDER (57) in this order. */
const C_LOCALE_ITEMS: readonly string[] = [
  "US-ASCII",
  "%a %b %e %H:%M:%S %Y",
  "%m/%d/%y",
  "%H:%M:%S",
  "%I:%M:%S %p",
  "AM",
  "PM",
  ...WEEKDAYS,
  ...WEEKDAYS.map(short),
  ...MONTHS,
  ...MONTHS.map(short),
  ...["", "", "", "", ""], // The era formats and alternative digits.
  ".",
  "",
  "^[yY]",
  "^[nN]",
  "yes",
  "no",
  "",
  "md",
];

/** nl_langinfo in the C locale, the only one the guest runs in; an unknown item is empty. */
export function langinfoImports(heap: Pick<GuestHeap, "string">): Record<string, GuestImport> {
  const strings = new Map<string, number>();
  const item: GuestImport = (a) => {
    const text = C_LOCALE_ITEMS[a(0)] ?? "";
    let pointer = strings.get(text);
    if (pointer === undefined) strings.set(text, (pointer = heap.string(text)));
    return pointer;
  };
  return { _nl_langinfo: item, _nl_langinfo_l: item };
}
