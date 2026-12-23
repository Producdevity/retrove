/** What the bundler knows of the imports between modules. */
export interface ModuleGraph {
  getModuleInfo(id: string): {
    readonly isEntry: boolean;
    readonly importers: readonly string[];
    readonly dynamicImporters: readonly string[];
  } | null;
}
const PLAYER = /[\\/]player\.html$/u;
const FRAMEWORK = /[\\/](framework-[\w-]+)\.ts$/u;
/** Shared code every framework needs, too small for files of its own. */
const FRAMEWORK_TOOLS = /[\\/]runtime[\\/]ios[\\/]frameworks[\\/]/u;

/** The pages and the parts loaded later that a module comes with, along static imports. */
function origins(id: string, graph: ModuleGraph): string[] {
  const users = new Set([id]);
  for (const user of users)
    for (const importer of graph.getModuleInfo(user)?.importers ?? []) users.add(importer);
  return [...users].filter((user) => {
    const info = graph.getModuleInfo(user);
    return info?.isEntry || info?.dynamicImporters.length;
  });
}

/**
 * The file a module goes to, or null for the bundler's own choice, which is a file for each set of
 * origins. The player gets what only it and frameworks have in one file, and what only frameworks
 * share is kept on first use as they are.
 */
export function chunkName(id: string, graph: ModuleGraph): string | null {
  if (FRAMEWORK_TOOLS.test(id)) return "runtime";
  const all = origins(id, graph),
    frameworks = all.flatMap((origin) => FRAMEWORK.exec(origin)?.[1] ?? []).sort(),
    others = all.filter((origin) => !FRAMEWORK.test(origin));
  if (others.length) return others.every((origin) => PLAYER.test(origin)) ? "runtime" : null;
  return frameworks.length > 1 ? frameworks.join("-").replaceAll("-framework-", "-") : null;
}
