import { fileURLToPath } from "node:url";
import type { Plugin } from "vite-plus";

const HELPER = "\0vite/preload-helper.js";
const EXPORTED = "export const __vitePreload = ";
const DOWNLOADS = fileURLToPath(new URL("../pwa/chunk-downloads.ts", import.meta.url));

/** The code that loads chunks, made to download them first, so that a failure can be repaired. */
export function downloadedFirst(helper: string): string {
  if (!helper.includes(EXPORTED)) throw new Error("Vite loads chunks in another way now.");
  return [
    `import { downloadChunks, keepChunks, runsChunks } from ${JSON.stringify(DOWNLOADS)};`,
    helper.replace(EXPORTED, "const loadNow = "),
    `${EXPORTED}(load, files, importer) => {`,
    "  const addresses = (files ?? []).map((file) =>",
    "    new URL(assetsURL(file, importer), import.meta.url).href);",
    "  return runsChunks()",
    "    ? downloadChunks(addresses).then(() => loadNow(load, files, importer))",
    "    : keepChunks(addresses);",
    "};",
  ].join("\n");
}

/** An import that Vite gives no files for, as the chunk is a single file without styles. */
const LONE_IMPORT = /import\((["'`])\.\/([^"'`]+)\1\)((?:;return\{[^{}]*\}\})?),\[\]/g;

/** Names the file of each chunk that is a single file, for the download before its import. */
export const nameLoneChunks = (code: string, directory: string): string =>
  code.replaceAll(
    LONE_IMPORT,
    (_, quote: string, file: string, rest: string) =>
      `import(${quote}./${file}${quote})${rest},[${JSON.stringify(directory + file)}]`,
  );

/** Chunks that are loaded on demand can be tried again after a failed download. */
export function chunkDownloads(): Plugin {
  return {
    name: "retrove-chunk-downloads",
    apply: "build",
    enforce: "post",
    transform: (code, id) => (id === HELPER ? downloadedFirst(code) : undefined),
    generateBundle: {
      // After Vite has filled in the files of the other chunks.
      order: "post",
      handler(_, bundle) {
        for (const chunk of Object.values(bundle))
          if (chunk.type === "chunk")
            chunk.code = nameLoneChunks(
              chunk.code,
              chunk.fileName.slice(0, chunk.fileName.lastIndexOf("/") + 1),
            );
      },
    },
  };
}

export type Imports = (id: string) => readonly string[];

/** Every module that `entries` reach over `imports`. */
export function reached(entries: Iterable<string>, imports: Imports): ReadonlySet<string> {
  const found = new Set(entries);
  for (const id of found) for (const imported of imports(id)) found.add(imported);
  return found;
}

/**
 * What the player loads at the start and no other page ever needs, for one file. Rolldown would
 * give every set of pages and chunks that share something a file of its own. A module that another
 * page needs, even on demand, must stay out, or that page would run the player.
 */
export class PlayerScript {
  #modules: ReadonlySet<string> = new Set();
  /** Works out the modules from the entries of the build. */
  find(player: string, others: readonly string[], atStart: Imports, onDemand: Imports): void {
    const elsewhere = others.map((entry) =>
      reached([entry], (id) => [...atStart(id), ...onDemand(id)]),
    );
    this.#modules = new Set(
      [...reached([player], atStart)].filter((id) => !elsewhere.some((other) => other.has(id))),
    );
  }
  readonly has = (id: string): boolean => this.#modules.has(id);
}

/** Lists the frameworks, which other pages download for the player but never run. */
export const CATALOG = /[\\/]frameworks[\\/]catalog\.ts$/u;
const isPlayer = (id: string): boolean => id.endsWith("/player.html");

/** Tells `script` which modules belong to the player's page alone. */
export function playerModules(script: PlayerScript): Plugin {
  return {
    name: "retrove-player-modules",
    apply: "build",
    buildEnd() {
      const entries = [...this.getModuleIds()].filter((id) => this.getModuleInfo(id)?.isEntry),
        player = entries.find(isPlayer);
      if (!player) throw new Error("The build has no player page.");
      script.find(
        player,
        entries.filter((id) => !isPlayer(id)),
        (id) => this.getModuleInfo(id)?.importedIds ?? [],
        (id) => (CATALOG.test(id) ? [] : (this.getModuleInfo(id)?.dynamicallyImportedIds ?? [])),
      );
    },
  };
}
