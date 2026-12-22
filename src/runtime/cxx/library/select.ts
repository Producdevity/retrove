import { keptFile } from "../../../pwa/kept-files";
import abiUrl from "../../../../web/vendor/cxxabi-armv7.bin?url";
import newerUrl from "../../../../web/vendor/libcxx-armv7.bin?url";
import gnuUrl from "../../../../web/vendor/libstdcxx-armv7.bin?url";
import xmlUrl from "../../../../web/vendor/libxml2-armv7.bin?url";
import bzip2Url from "../../../../web/vendor/libbz2-armv7.bin?url";
import type { MachOImage } from "../../ios/macho/macho";
import { unpackLibrary, type LibraryModule } from "./module";
import { isLibrarySymbol, searchedLibraries, type LibraryName, type LinkedSymbol } from "./names";

interface LibraryFile {
  readonly url: string;
  readonly what: string;
}
const ABI = "libc++abi";
const CXX = "the C++ library this app needs";
const FILES: Readonly<Record<LibraryName, LibraryFile>> = {
  "libc++abi": { url: abiUrl, what: CXX },
  "libc++": { url: newerUrl, what: CXX },
  "libstdc++": { url: gnuUrl, what: CXX },
  libxml2: { url: xmlUrl, what: "the XML library this app needs" },
  libbz2: { url: bzip2Url, what: "the compression library this app needs" },
};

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
  const { url, what } = FILES[name];
  return keptFile(url, what, unpackLibrary, signal);
}

/**
 * The guest libraries an executable needs: none while the host functions cover its imports,
 * libxml2 or libbz2 for their own symbols, libc++abi for what the shared C++ runtime adds, and
 * libc++ or libstdc++ for the rest.
 */
export async function selectLibraries(
  image: LinkedImage,
  hosted: (name: string) => boolean,
  load: LibraryLoader = loadLibrary,
): Promise<readonly NamedLibrary[]> {
  const missing = image.imports.filter(
    (symbol) => isLibrarySymbol(symbol) && !hosted(symbol.name) && !image.findExport(symbol.name),
  );
  const names = new Set<LibraryName>();
  let abi: LibraryModule | undefined;
  for (const symbol of missing) {
    const searched = searchedLibraries(symbol);
    if (searched.includes(ABI)) abi ??= await load(ABI);
    if (!searched.includes(ABI) || !abi?.exports.has(symbol.name))
      for (const name of searched) names.add(name);
  }
  names.delete(ABI);
  const modules = await Promise.all(
    [...names].map(async (name) => ({ name, module: await load(name) })),
  );
  return abi ? [{ name: ABI, module: abi }, ...modules] : modules;
}
