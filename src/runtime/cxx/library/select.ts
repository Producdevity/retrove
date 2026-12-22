import { keptFile } from "../../../pwa/kept-files";
import abiUrl from "../../../../web/vendor/cxxabi-armv7.bin?url";
import newerUrl from "../../../../web/vendor/libcxx-armv7.bin?url";
import gnuUrl from "../../../../web/vendor/libstdcxx-armv7.bin?url";
import type { MachOImage } from "../../ios/macho/macho";
import { unpackLibrary, type LibraryModule } from "./module";
import { isCxxSymbol, searchedLibraries, type LibraryName, type LinkedSymbol } from "./names";

const FILES: Readonly<Record<LibraryName, string>> = {
  "libc++abi": abiUrl,
  "libc++": newerUrl,
  "libstdc++": gnuUrl,
};
const WHAT = "the C++ library this app needs";

export interface NamedLibrary {
  readonly name: LibraryName;
  readonly module: LibraryModule;
}
export interface LinkedImage extends Pick<MachOImage, "findExport"> {
  readonly imports: readonly LinkedSymbol[];
}
export type LibraryLoader = (name: LibraryName) => Promise<LibraryModule>;

/** Reads a library kept on this device, or downloads and keeps it. */
export function loadLibrary(name: LibraryName, signal?: AbortSignal): Promise<LibraryModule> {
  return keptFile(FILES[name], WHAT, unpackLibrary, signal);
}

/**
 * The guest C++ libraries an executable needs: none while the host functions cover its imports,
 * libc++abi for what the shared runtime adds, and libc++ or libstdc++ for the rest.
 */
export async function selectLibraries(
  image: LinkedImage,
  hosted: (name: string) => boolean,
  load: LibraryLoader = loadLibrary,
): Promise<readonly NamedLibrary[]> {
  const missing = image.imports.filter(
    ({ name }) => isCxxSymbol(name) && !hosted(name) && !image.findExport(name),
  );
  if (!missing.length) return [];
  const abi = await load("libc++abi");
  const names = new Set<LibraryName>();
  for (const binding of missing)
    if (!abi.exports.has(binding.name))
      for (const name of searchedLibraries(binding)) if (name !== "libc++abi") names.add(name);
  const modules = await Promise.all(
    [...names].map(async (name) => ({ name, module: await load(name) })),
  );
  return [{ name: "libc++abi", module: abi }, ...modules];
}
