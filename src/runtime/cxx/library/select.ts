import type { MachOImage } from "../../ios/macho/macho";
import { unpackLibrary, type LibraryModule } from "./module";

const LIBRARIES = {
  "libc++abi": async () => unpackLibrary(await import("../../../../web/vendor/cxxabi-armv7.mjs")),
  "libc++": async () => unpackLibrary(await import("../../../../web/vendor/libcxx-armv7.mjs")),
  "libstdc++": async () =>
    unpackLibrary(await import("../../../../web/vendor/libstdcxx-armv7.mjs")),
} as const;
export type LibraryName = keyof typeof LIBRARIES;
export interface NamedLibrary {
  readonly name: LibraryName;
  readonly module: LibraryModule;
}
/** C++ symbols: mangled names and the C++ ABI's own functions. */
const CXX_SYMBOL = /^(__Z|___cxa_|___dynamic_cast$)/;
const LIBRARY_FILE = /\/(libc\+\+|libstdc\+\+)\.[^/]*dylib$/;
const NEWER_SYMBOL = /St3__1/;

type Import = Pick<MachOImage["imports"][number], "name" | "library">;
export interface LinkedImage extends Pick<MachOImage, "findExport"> {
  readonly imports: readonly Import[];
}

/** The library that defines a symbol beyond libc++abi; flat lookups go by the mangled name. */
function owner({ name, library }: Import): "libc++" | "libstdc++" | undefined {
  const file = LIBRARY_FILE.exec(library ?? "")?.[1];
  if (file === "libc++" || file === "libstdc++") return file;
  if (library?.includes("libc++abi")) return undefined;
  return NEWER_SYMBOL.test(name) ? "libc++" : "libstdc++";
}

/**
 * The guest C++ libraries an executable needs: none while the host functions cover its imports,
 * libc++abi for what the shared runtime adds, and libc++ or libstdc++ for the rest.
 */
export async function selectLibraries(
  image: LinkedImage,
  hosted: (name: string) => boolean,
): Promise<readonly NamedLibrary[]> {
  const missing = image.imports.filter(
    (binding) =>
      CXX_SYMBOL.test(binding.name) && !hosted(binding.name) && !image.findExport(binding.name),
  );
  if (!missing.length) return [];
  const abi = await LIBRARIES["libc++abi"]();
  const names = new Set<LibraryName>();
  for (const binding of missing) {
    const library = abi.exports.has(binding.name) ? undefined : owner(binding);
    if (library) names.add(library);
  }
  const modules = await Promise.all(
    [...names].map(async (name) => ({ name, module: await LIBRARIES[name]() })),
  );
  return [{ name: "libc++abi", module: abi }, ...modules];
}
