import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { fetchShipped } from "../../cxx/library/shipped-files";
import { parseReference, parseSurface } from "./api";
import { compatibility } from "./compatibility";
import { libraryExports } from "./surface";

const GNU = "/usr/lib/libstdc++.6.dylib";
const NEWER = "/usr/lib/libc++.1.dylib";
const SUBSTR = "__ZNKSs6substrEmm";
const MUTEX_LOCK = "__ZNSt3__15mutex4lockEv";
const DEMANGLE = "___cxa_demangle";
const ABSENT = "___cxa_allocate_dependent_exception";
beforeEach(() => vi.stubGlobal("fetch", fetchShipped));
afterEach(() => vi.unstubAllGlobals());

/** Which of the symbols a game imports count as implemented. */
async function implemented(
  ...symbols: [name: string, library: string | null][]
): Promise<Record<string, boolean>> {
  const exported = [...(await libraryExports())].map(
    ([name, names]) => [name, names.join(" ")] as const,
  );
  const surface = parseSurface({
    symbols: "_printf ___cxa_throw",
    classes: {},
    libraries: Object.fromEntries(exported),
  });
  const { frameworks } = compatibility(parseReference({ ios: "7.1", frameworks: [] }), surface, {
    libraries: [GNU, NEWER],
    classes: [],
    selectors: [],
    symbols: symbols.map(([name, library]) => ({ name, library, optional: false })),
  });
  const items = frameworks.flatMap(({ sections }) => sections.flatMap((section) => section.items));
  return Object.fromEntries(items.map((item) => [`_${item.name}`, item.implemented]));
}

test("a game's C++ imports count when the library it links exports them", async () => {
  expect(
    await implemented([SUBSTR, GNU], [MUTEX_LOCK, NEWER], [DEMANGLE, GNU], ["___cxa_throw", GNU]),
  ).toEqual({ [SUBSTR]: true, [MUTEX_LOCK]: true, [DEMANGLE]: true, ___cxa_throw: true });
});

test("flat lookups go by the mangled name", async () => {
  expect(await implemented([SUBSTR, null], [MUTEX_LOCK, null])).toEqual({
    [SUBSTR]: true,
    [MUTEX_LOCK]: true,
  });
});

test("C functions count when the C library a game links has them", async () => {
  const xml = "/usr/lib/libxml2.2.dylib";
  expect(
    await implemented(
      ["_xmlReadMemory", xml],
      ["_xmlEscapeFormatString", xml],
      ["_BZ2_bzDecompress", "/usr/lib/libbz2.1.0.dylib"],
      ["_xmlFreeDoc", null],
    ),
  ).toEqual({
    _xmlReadMemory: true,
    _xmlEscapeFormatString: false,
    _BZ2_bzDecompress: true,
    _xmlFreeDoc: false,
  });
});

test("a symbol no library exports, or only the other one does, stays missing", async () => {
  expect(await implemented([ABSENT, GNU], ["__ZN4Game4playEv", GNU], [MUTEX_LOCK, GNU])).toEqual({
    [ABSENT]: false,
    __ZN4Game4playEv: false,
    [MUTEX_LOCK]: false,
  });
});

test("an API list without C++ libraries still parses", () => {
  const surface = parseSurface({ symbols: "_printf", classes: {} });
  expect(surface.libraries.size).toBe(0);
});
