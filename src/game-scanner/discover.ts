import { readdir, realpath, stat } from "node:fs/promises";
import { basename, join } from "node:path";

export const PackageKind = { Ipa: "ipa", App: "app" } as const;
export type PackageKind = (typeof PackageKind)[keyof typeof PackageKind];
export interface FoundPackage {
  readonly path: string;
  readonly kind: PackageKind;
}
/** macOS writes these beside each file on drives without extended attributes. */
const APPLE_DOUBLE = "._";

function packageKind(name: string, isDirectory: boolean): PackageKind | undefined {
  if (name.startsWith(APPLE_DOUBLE)) return undefined;
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (isDirectory) return extension === "app" ? PackageKind.App : undefined;
  return extension === "ipa" ? PackageKind.Ipa : undefined;
}

/** Finds IPAs and unpacked apps under `roots`, each once even when reachable by several paths. */
export async function findPackages(
  roots: readonly string[],
  problem: (path: string, error: unknown) => void,
): Promise<FoundPackage[]> {
  const seen = new Set<string>(),
    found: FoundPackage[] = [];
  const visit = async (path: string): Promise<void> => {
    try {
      const real = await realpath(path);
      if (seen.has(real)) return;
      seen.add(real);
      const isDirectory = (await stat(real)).isDirectory();
      const kind = packageKind(basename(path), isDirectory);
      if (kind) found.push({ path, kind });
      else if (isDirectory)
        for (const name of (await readdir(real)).sort()) await visit(join(path, name));
    } catch (error) {
      problem(path, error);
    }
  };
  for (const root of roots) await visit(root);
  return found;
}
