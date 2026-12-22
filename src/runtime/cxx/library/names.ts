export const LIBRARY_NAMES = ["libc++abi", "libc++", "libstdc++", "libxml2", "libbz2"] as const;
export type LibraryName = (typeof LIBRARY_NAMES)[number];

/** C++ symbols: mangled names and the C++ ABI's own functions. */
const CXX_SYMBOL = /^(__Z|___cxa_|___dynamic_cast$)/;
const LIBRARY_FILE = /\/(libc\+\+|libstdc\+\+)\.[^/]*dylib$/;
const NEWER_SYMBOL = /St3__1/;
const C_LIBRARY_FILE = /\/(libxml2|libbz2)\.[^/]*dylib$/;

export interface LinkedSymbol {
  readonly name: string;
  /** The library the app expects it in; flat lookups name none. */
  readonly library: string | null;
}
/** The guest library that has every symbol an app links from this file. */
function cLibrary(library: string | null): LibraryName | undefined {
  const file = C_LIBRARY_FILE.exec(library ?? "")?.[1];
  return LIBRARY_NAMES.find((name) => name === file);
}
/** Whether an app can start without this library: only what calls one of its functions needs it. */
export function isOptional(name: LibraryName): boolean {
  return name === "libxml2" || name === "libbz2";
}
/** Whether a guest library can have this symbol. */
export function isLibrarySymbol({ name, library }: LinkedSymbol): boolean {
  return CXX_SYMBOL.test(name) || cLibrary(library) !== undefined;
}

/** The guest libraries that are searched for a symbol, in order. */
export function searchedLibraries({ name, library }: LinkedSymbol): readonly LibraryName[] {
  const single = cLibrary(library);
  if (single) return [single];
  const file = LIBRARY_FILE.exec(library ?? "")?.[1];
  if (file === "libc++" || file === "libstdc++") return ["libc++abi", file];
  if (library?.includes("libc++abi")) return ["libc++abi"];
  return ["libc++abi", NEWER_SYMBOL.test(name) ? "libc++" : "libstdc++"];
}
