import { expect, test } from "vite-plus/test";
import { read32 } from "../../memory/guest-memory";
import { Errno } from "./bsd-errno";
import { localeObjectImports, localeVariants } from "./locale-functions";
import { fixture } from "./posix-fixture";
import type { SystemImport } from "./system/types";

const ALL_CATEGORIES = 63;
const NAMES = [
  ...["___maskrune", "___tolower", "___toupper", "_btowc", "_localeconv", "_mbrlen", "_mbrtowc"],
  ...["_mbsnrtowcs", "_mbsrtowcs", "_mbtowc", "_strcoll", "_strftime", "_strtod", "_strtof"],
  ...["_strtol", "_strtold", "_strtoll", "_strtoul", "_strtoull", "_strxfrm", "_wcrtomb"],
  ...["_wcscoll", "_wcsnrtombs", "_wcsxfrm", "_wctob", "_asprintf", "_snprintf", "_sscanf"],
  ...["_vasprintf", "_vsnprintf", "_vsscanf"],
];

test("xlocale functions pass their plain forms every argument but the locale", async () => {
  const seen: number[][] = [];
  const plain: SystemImport = (a) => {
    seen.push([a(0), a(1), a(2), a(3)]);
    return 0;
  };
  const variants = localeVariants(Object.fromEntries(NAMES.map((name) => [name, plain])));
  const call = (name: string) => variants[name]?.((index) => index + 10);
  await call("_strtod_l");
  await call("_snprintf_l");
  await call("_sscanf_l");
  expect(seen).toEqual([
    [10, 11, 12, 13],
    [10, 11, 13, 14],
    [10, 12, 13, 14],
  ]);
  expect(variants["____tolower_l"]).toBeDefined();
});

test("newlocale makes C locales and refuses every other name", async () => {
  const { cpu, heap, errno, text } = await fixture();
  const imports = localeObjectImports(cpu, heap, () => errno);
  const call = (name: string, ...args: number[]) => imports[name]?.((index) => args[index] ?? 0);
  const locale = call("_newlocale", ALL_CATEGORIES, text("C"), 0);
  expect(locale).not.toBe(0);
  expect(call("_newlocale", ALL_CATEGORIES, text("POSIX"), Number(locale))).toBe(locale);
  expect(call("_newlocale", ALL_CATEGORIES, text("de_DE.UTF-8"), 0)).toBe(0);
  expect(read32(cpu, errno)).toBe(Errno.NoEntry);
  expect(call("_duplocale", Number(locale))).not.toBe(locale);
  expect(call("_freelocale", Number(locale))).toBe(0);
  expect(call("_newlocale", ALL_CATEGORIES, 0, 0)).toBe(0);
  expect(read32(cpu, errno)).toBe(Errno.Invalid);
});
