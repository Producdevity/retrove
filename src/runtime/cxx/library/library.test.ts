import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { GuestLibraries, type LibraryLinks } from "./install";
import type { LibraryModule } from "./module";
import { fetchShipped } from "./shipped-files";
import { selectLibraries, type LinkedImage, type NamedLibrary } from "./select";

const GNU = "/usr/lib/libstdc++.6.dylib";
const NEWER = "/usr/lib/libc++.1.dylib";
const APPEND = "__ZNSs6appendEPKcm";
const SPLIT = "__ZNKSs6substrEmm";
const VECTOR_ERROR = "__ZNKSt3__120__vector_base_commonILb1EE20__throw_length_errorEv";
const DEMANGLE = "___cxa_demangle";
const BASE = 0x10000;
const HOSTED = 0x500;
const PAGE = 4096;

const network = vi.fn(fetchShipped);
beforeEach(() => vi.stubGlobal("fetch", network.mockClear()));
afterEach(() => vi.unstubAllGlobals());
const program = (...imports: [name: string, library?: string][]) => ({
  imports: imports.map(([name, library]) => ({ name, library: library ?? null })),
  findExport: () => null,
});
async function selected(image: LinkedImage, hosted: readonly string[] = []): Promise<string[]> {
  const libraries = await selectLibraries(image, (name) => hosted.includes(name));
  return libraries.map(({ name }) => name);
}

test("no library loads while the host covers an app's C++ imports, or it has none", async () => {
  expect(await selected(program(["_printf"], ["_objc_msgSend"]))).toEqual([]);
  expect(await selected(program([APPEND, GNU]), [APPEND])).toEqual([]);
  expect(network).not.toHaveBeenCalled();
});

test("the app's own definitions need no library", async () => {
  const image = { ...program([SPLIT, GNU]), findExport: () => 1 };
  expect(await selected(image)).toEqual([]);
});

test("imports beyond the host's load the library that defines them", async () => {
  expect(await selected(program([SPLIT, GNU], [APPEND, GNU]), [APPEND])).toEqual([
    "libc++abi",
    "libstdc++",
  ]);
  expect(await selected(program([VECTOR_ERROR, NEWER]))).toEqual(["libc++abi", "libc++"]);
  expect(await selected(program([DEMANGLE, NEWER]))).toEqual(["libc++abi"]);
  // Flat lookups name no library, so the mangled name decides.
  expect(await selected(program([VECTOR_ERROR]))).toEqual(["libc++abi", "libc++"]);
  expect(await selected(program([SPLIT]))).toEqual(["libc++abi", "libstdc++"]);
});

test("a C library loads alone, by the file an app links", async () => {
  const xml = ["_xmlFree", "/usr/lib/libxml2.2.dylib"] satisfies [string, string];
  const unpack = ["_BZ2_bzDecompress", "/usr/lib/libbz2.1.0.dylib"] satisfies [string, string];
  expect(await selected(program(xml))).toEqual(["libxml2"]);
  expect(await selected(program(xml, unpack))).toEqual(["libxml2", "libbz2"]);
  expect(await selected(program(["_xmlFree"]))).toEqual([]);
});

test("only a C library can be passed over when it cannot be loaded", async () => {
  const failure = new Error("offline"),
    skipped = vi.fn();
  const load = () => Promise.reject(failure);
  const select = (image: LinkedImage, ...rest: [typeof skipped] | []) =>
    selectLibraries(image, () => false, load, ...rest);
  const xml = program(["_xmlReadMemory", "/usr/lib/libxml2.2.dylib"]);
  expect(await select(xml, skipped)).toEqual([]);
  expect(skipped.mock.calls).toEqual([["libxml2", failure]]);
  await expect(select(xml)).rejects.toBe(failure);
  await expect(select(program([SPLIT, GNU]), skipped)).rejects.toBe(failure);
});

function installed(libraries: readonly NamedLibrary[], links: Partial<LibraryLinks> = {}) {
  const memory = new DataView(new ArrayBuffer(BASE + PAGE * 8)),
    protections: number[][] = [];
  let next = BASE;
  const guest = new GuestLibraries(
    {
      write: (address, bytes) => new Uint8Array(memory.buffer).set(bytes, address),
      protect: (...range) => protections.push(range),
    },
    { alloc: (bytes) => (next += bytes) - bytes },
    { app: () => undefined, host: () => HOSTED, ...links },
  );
  for (const library of libraries) guest.install(library);
  return { guest, protections, word: (at: number) => memory.getUint32(at, true) };
}
function library(name: NamedLibrary["name"], change: Partial<LibraryModule>): NamedLibrary {
  const empty = { bytes: new Uint8Array(32), size: PAGE * 2, dataStart: PAGE, rebases: [] };
  const tables = { initializers: [], imports: new Map(), exports: new Map() };
  return { name, module: { ...empty, ...tables, ...change } };
}

test("installing relocates words, binds imports with their addends and protects code", () => {
  const bytes = new Uint8Array(32);
  new DataView(bytes.buffer).setUint32(0, 0x20, true);
  new DataView(bytes.buffer).setUint32(4, 8, true);
  const { guest, protections, word } = installed([
    library("libc++abi", {
      ...{ bytes, rebases: [0], initializers: [0x10] },
      imports: new Map([
        ["_vtable", [4]],
        ["___dso_handle", [8]],
      ]),
      exports: new Map([["_shared", 0x18]]),
    }),
    library("libstdc++", { imports: new Map([["_shared", [0]]]) }),
  ]);
  expect([word(BASE), word(BASE + 4), word(BASE + 8)]).toEqual([BASE + 0x20, HOSTED + 8, BASE]);
  expect(word(BASE + PAGE * 2)).toBe(BASE + 0x18);
  expect(guest.initializers).toEqual([BASE + 0x10]);
  expect(protections[0]).toEqual([BASE, PAGE, 5]);
});

test("an app replaces operator new in every library, and nothing else", () => {
  const imports = new Map([
    ["__Znwm", [0]],
    [APPEND, [4]],
  ]);
  const { word } = installed([library("libstdc++", { imports })], { app: () => 0x900 });
  expect([word(BASE), word(BASE + 4)]).toEqual([0x900, HOSTED]);
});

test("a full guest heap names the library that did not fit", () => {
  const memory = { write: () => undefined, protect: () => undefined };
  const links = { app: () => undefined, host: () => HOSTED };
  const guest = new GuestLibraries(memory, { alloc: () => 0 }, links);
  expect(() => guest.install(library("libc++", {}))).toThrow("Guest heap exhausted loading libc++");
});
