import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import type { GuestHeap } from "./guest-imports";
import type { SystemImport } from "./system/types";

const C_LOCALES: readonly string[] = ["", "C", "POSIX"];
const FAILURE = -1;
const CATALOG_DEFAULT = Argument.Fourth;

/** xlocale functions whose locale_t follows the plain function's arguments. */
const TRAILING = [
  "___maskrune",
  "____tolower",
  "____toupper",
  "_btowc",
  "_localeconv",
  "_mbrlen",
  "_mbrtowc",
  "_mbsnrtowcs",
  "_mbsrtowcs",
  "_mbtowc",
  "_strcoll",
  "_strftime",
  "_strtod",
  "_strtof",
  "_strtol",
  "_strtold",
  "_strtoll",
  "_strtoul",
  "_strtoull",
  "_strxfrm",
  "_wcrtomb",
  "_wcscoll",
  "_wcsnrtombs",
  "_wcsxfrm",
  "_wctob",
] as const;
/** Formatting functions that take the locale_t before the format string, at this argument. */
const BEFORE_FORMAT = [
  ["_asprintf", 1],
  ["_snprintf", Argument.Third],
  ["_sscanf", 1],
  ["_vasprintf", 1],
  ["_vsnprintf", Argument.Third],
  ["_vsscanf", 1],
] as const;
/** Darwin spells the plain form of these two without the extra underscore. */
const PLAIN_NAMES: Readonly<Partial<Record<string, string>>> = {
  ____tolower: "___tolower",
  ____toupper: "___toupper",
};

/** Every locale_t is the C locale, so each function is its plain form without that argument. */
export function localeVariants(funcs: Record<string, SystemImport>): Record<string, SystemImport> {
  const variants: Record<string, SystemImport> = {};
  const plain = (name: string): SystemImport => {
    const found = funcs[PLAIN_NAMES[name] ?? name];
    if (!found) throw new Error(`Missing C function ${name}`);
    return found;
  };
  for (const name of TRAILING) variants[`${name}_l`] = plain(name);
  for (const [name, position] of BEFORE_FORMAT) {
    const target = plain(name);
    variants[`${name}_l`] = (a) => target((index) => a(index < position ? index : index + 1));
  }
  return variants;
}

/** newlocale knows the C locale alone, as setlocale does; no message catalogues are installed. */
export function localeObjectImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  const live = new Set<number>();
  const missing = (result: number): number => {
    write32(cpu, errno(), Errno.NoEntry);
    return result;
  };
  return {
    ____mb_cur_max_l: () => 1,
    ____mb_cur_max: () => 1,
    _newlocale: (a) => {
      if (!a(1)) {
        write32(cpu, errno(), Errno.Invalid);
        return 0;
      }
      if (!C_LOCALES.includes(readString(cpu, a(1)))) return missing(0);
      const base = a(Argument.Third);
      if (live.has(base)) return base;
      const locale = heap.zero(WORD_BYTES);
      live.add(locale);
      return locale;
    },
    _duplocale: () => {
      const locale = heap.zero(WORD_BYTES);
      live.add(locale);
      return locale;
    },
    _freelocale: (a) => {
      if (live.delete(a(0))) heap.free(a(0));
      return 0;
    },
    _catopen: () => missing(FAILURE),
    _catgets: (a) => a(CATALOG_DEFAULT),
    _catclose: () => {
      write32(cpu, errno(), Errno.BadDescriptor);
      return FAILURE;
    },
  };
}
