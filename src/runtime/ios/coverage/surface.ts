import { IMAGE_TEXTURE_CALLS } from "../../graphics/gles/image-textures";
import { dataSymbolNames } from "../objc/exported-data";
import { LIBRARY_NAMES, type LibraryName } from "../../cxx/library/names";
import { loadLibrary } from "../../cxx/library/select";
import type { IpaArchive } from "../package/ipa";
import type { HostClass } from "../objc/class-registry";
import { assemble, openExecutable, release } from "../runtime/assemble";
import type { Resources } from "../runtime/guest-imports";
import { GuestReport } from "../runtime/guest-report";
import { resolveOptions } from "../runtime/options";
import { RunState } from "../runtime/run-state";

/** Everything a guest can link against or message, read from the runtime's own tables. */
export interface RuntimeSurface {
  readonly symbols: readonly string[];
  readonly classes: readonly HostClass[];
}
/** What each compiled guest library exports, read from the files the site ships. */
export async function libraryExports(): Promise<ReadonlyMap<LibraryName, readonly string[]>> {
  const entries = LIBRARY_NAMES.map(async (name) => {
    const { exports } = await loadLibrary(name);
    return [name, [...exports.keys()].sort()] as const;
  });
  return new Map(await Promise.all(entries));
}
/** Calls between parts of the runtime, which no iOS framework exports. */
const HOST_CALLS: ReadonlySet<string> = new Set(Object.values(IMAGE_TEXTURE_CALLS));
/** The frameworks an app has to link before the runtime loads them. */
const OPTIONAL_FRAMEWORKS = ["/System/Library/Frameworks/CoreData.framework/CoreData"];
const CLASS_SYMBOL = /^_OBJC_(META)?CLASS_\$_/u;

/**
 * Assembles the runtime for `ipa` without running it. Constants are created when an app asks for
 * them, so `candidates` lists the names to ask for.
 */
export async function runtimeSurface(
  ipa: IpaArchive,
  candidates: readonly string[],
): Promise<RuntimeSurface> {
  const options = resolveOptions({}),
    state = new RunState(),
    report = new GuestReport(state, options.report, options.diagnostic),
    resources: Resources = {};
  try {
    const executable = await openExecutable(ipa, options, report);
    const { lookup, frameworks } = await assemble(ipa, options, report, executable, resources);
    await frameworks.objc.loadLinkedFrameworks(OPTIONAL_FRAMEWORKS);
    const classes = frameworks.objc.hostClasses();
    const symbols = new Set<string>();
    for (const name of new Set([...lookup.names(), ...dataSymbolNames(), ...candidates])) {
      if (CLASS_SYMBOL.test(name) || HOST_CALLS.has(name)) continue;
      const { address, host } = lookup.find(name);
      if (host || (address !== null && address !== undefined)) symbols.add(name);
    }
    return { symbols: [...symbols].sort(), classes };
  } finally {
    await release(state, resources);
  }
}
