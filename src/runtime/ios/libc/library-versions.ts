import { readString, type GuestMemory } from "../../memory/guest-memory";
import type { GuestImport } from "./guest-imports";

const MAJOR_SHIFT = 16;
const MINOR_SHIFT = 8;
const NOT_LINKED = -1;
const LIBRARY_PREFIX = "lib";
const FRAMEWORK_SUFFIX = ".framework";
const DYLIB_SUFFIX = ".dylib";

export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}
/** The current_version each library the runtime provides reports on iOS 7.1, by name as in -l or -framework. */
export const LibraryVersions: Readonly<Record<string, Version>> = {
  UIKit: { major: 2935, minor: 137, patch: 0 },
  Foundation: { major: 1047, minor: 25, patch: 0 },
  CoreFoundation: { major: 847, minor: 24, patch: 0 },
  System: { major: 1197, minor: 1, patch: 1 },
};

const pack = ({ major, minor, patch }: Version): number =>
  (major << MAJOR_SHIFT) | (minor << MINOR_SHIFT) | patch;

/** dyld matches a library by the leaf of its path without lib prefix, version and extension. */
function libraryName(argument: string): string {
  const leaf = argument.slice(argument.lastIndexOf("/") + 1);
  if (leaf.endsWith(FRAMEWORK_SUFFIX)) return leaf.slice(0, -FRAMEWORK_SUFFIX.length);
  if (!leaf.endsWith(DYLIB_SUFFIX)) return leaf;
  const stem = leaf.startsWith(LIBRARY_PREFIX) ? leaf.slice(LIBRARY_PREFIX.length) : leaf;
  const dot = stem.indexOf(".");
  return dot < 0 ? stem : stem.slice(0, dot);
}

/**
 * NSVersionOfRunTimeLibrary and NSVersionOfLinkTimeLibrary, packed as major<<16 | minor<<8 | patch.
 * The link-time answer is the version the runtime provides: Retrove does not keep the version an
 * app recorded in its load commands.
 */
export function libraryVersionImports(cpu: GuestMemory): Record<string, GuestImport> {
  const version = (a: (index: number) => number): number => {
    const known = a(0) ? LibraryVersions[libraryName(readString(cpu, a(0)))] : undefined;
    return known ? pack(known) : NOT_LINKED;
  };
  return { _NSVersionOfRunTimeLibrary: version, _NSVersionOfLinkTimeLibrary: version };
}
