import type { Plugin } from "vite-plus";
import { KEPT_SCRIPT } from "../pwa/kept-files";
import { CATALOG, reached, type Imports } from "./chunk-plugin";

/**
 * The modules of the frameworks that few apps use, with what only those need. Their chunks are
 * named alike, so that the pages and the service worker can tell them from the app shell.
 */
export class FrameworkScripts {
  #modules: ReadonlySet<string> = new Set();
  /** `entries` are those of the build and `frameworks` what the catalogue of them loads on demand. */
  find(entries: readonly string[], frameworks: readonly string[], imports: Imports): void {
    const listed = new Set(frameworks),
      shell = reached(entries, (id) => imports(id).filter((next) => !listed.has(next)));
    this.#modules = new Set([...reached(frameworks, imports)].filter((id) => !shell.has(id)));
  }
  readonly fileName = ({
    name,
    moduleIds,
  }: {
    readonly name: string;
    readonly moduleIds: readonly string[];
  }): string => {
    const kept = moduleIds.length > 0 && moduleIds.every((id) => this.#modules.has(id)),
      prefix = kept && !name.startsWith(KEPT_SCRIPT) ? KEPT_SCRIPT : "";
    return `assets/${prefix}[name]-[hash].js`;
  };
}

/** Tells `scripts` which modules belong to the frameworks alone. */
export function frameworkModules(scripts: FrameworkScripts): Plugin {
  return {
    name: "retrove-framework-modules",
    apply: "build",
    buildEnd() {
      const all = [...this.getModuleIds()];
      scripts.find(
        all.filter((id) => this.getModuleInfo(id)?.isEntry),
        all
          .filter((id) => CATALOG.test(id))
          .flatMap((id) => this.getModuleInfo(id)?.dynamicallyImportedIds ?? []),
        (id) => {
          const { importedIds = [], dynamicallyImportedIds = [] } = this.getModuleInfo(id) ?? {};
          return [...importedIds, ...dynamicallyImportedIds];
        },
      );
    },
  };
}
