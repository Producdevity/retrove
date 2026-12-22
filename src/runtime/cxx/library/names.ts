export const LIBRARY_NAMES = ["libc++abi", "libc++", "libstdc++"] as const;
export type LibraryName = (typeof LIBRARY_NAMES)[number];

/** C++ symbols: mangled names and the C++ ABI's own functions. */
const CXX_SYMBOL = /^(__Z|___cxa_|___dynamic_cast$)/;
const LIBRARY_FILE = /\/(libc\+\+|libstdc\+\+)\.[^/]*dylib$/;
const NEWER_SYMBOL = /St3__1/;

export interface LinkedSymbol {
  readonly name: string;
  /** The library the app expects it in; flat lookups name none. */
  readonly library: string | null;
}
export function isCxxSymbol(name: string): boolean {
  return CXX_SYMBOL.test(name);
}

/** The guest libraries that are searched for a C++ symbol, in order. */
export function searchedLibraries({ name, library }: LinkedSymbol): readonly LibraryName[] {
  const file = LIBRARY_FILE.exec(library ?? "")?.[1];
  if (file === "libc++" || file === "libstdc++") return ["libc++abi", file];
  if (library?.includes("libc++abi")) return ["libc++abi"];
  return ["libc++abi", NEWER_SYMBOL.test(name) ? "libc++" : "libstdc++"];
}
