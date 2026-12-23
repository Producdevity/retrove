import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { Plugin } from "vite-plus";
import { isKeptScript, KEPT_FILES } from "../pwa/kept-files";
import { reached } from "./chunk-plugin";
import { headersFile } from "./headers-file";
const STATIC_FILES = [
  "app.webmanifest",
  "icons/icon.svg",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
] as const;
const SERVICE_WORKER = "sw.js";
const SOURCE_ARCHIVE_LIMIT = 33_554_432;
const SOURCE_ARCHIVE = "source.tar.gz";
function sourceArchive(): Uint8Array {
  const files = execFileSync("git", [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  return execFileSync("tar", ["-czf", "-", "--null", "-T", "-"], {
    input:
      files
        .toString("utf8")
        .split("\0")
        .filter((path) => path && existsSync(path))
        .join("\0") + "\0",
    maxBuffer: SOURCE_ARCHIVE_LIMIT,
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
}
interface BuiltFile {
  readonly type: string;
  /** The source names of an asset. */
  readonly names?: readonly string[];
  /** The source name of a chunk. */
  readonly name?: string | undefined;
  readonly isDynamicEntry?: boolean;
  readonly imports?: readonly string[];
}
type Bundle = Readonly<Record<string, BuiltFile>>;

/** A kept script and those that it needs with it. */
function keptScripts(bundle: Bundle, script: string): string[] {
  const imports = (path: string) => bundle[path]?.imports ?? [];
  return [...reached([script], (path) => imports(path).filter(isKept))].map((path) => `/${path}`);
}
const isKept = (path: string): boolean => isKeptScript(`/${path}`);

/** Splits a build into the shell every visitor installs and the files kept on first use. */
export function offlineFiles(bundle: Bundle): {
  shell: string[];
  kept: Record<string, readonly string[]>;
} {
  const shell: string[] = [],
    kept: Record<string, readonly string[]> = {};
  for (const [path, { names = [], name: chunk = "", isDynamicEntry }] of Object.entries(bundle)) {
    const file = KEPT_FILES.find((name) => names.includes(name));
    if (file) kept[file] = [`/${path}`];
    else if (!isKept(path)) shell.push(`/${path}`);
    // What frameworks share is listed with each of them.
    else if (isDynamicEntry) kept[`${chunk}.js`] = keptScripts(bundle, path);
  }
  const absent = KEPT_FILES.filter((file) => !kept[file]);
  if (absent.length) throw new Error(`The build lacks ${absent.join(", ")}.`);
  const listed = new Set(Object.values(kept).flat()),
    lost = Object.keys(bundle).filter((path) => isKept(path) && !listed.has(`/${path}`));
  if (lost.length) throw new Error(`No framework loads ${lost.join(", ")}.`);
  return { shell: shell.filter((path) => path !== `/${SERVICE_WORKER}`).sort(), kept };
}
export function offlineAssets(): Plugin {
  return {
    name: "retrove-offline-assets",
    apply: "build",
    generateBundle: {
      order: "post",
      async handler(_options, bundle) {
        for (const path of STATIC_FILES) {
          const source = await readFile(path);
          this.emitFile({ type: "asset", fileName: path, source });
        }
        const { shell, kept } = offlineFiles(bundle);
        const assets = [...STATIC_FILES.map((path) => `/${path}`), ...shell];
        const version = createHash("sha256");
        for (const [filename, output] of Object.entries(bundle).sort(([left], [right]) =>
          left.localeCompare(right),
        )) {
          if (filename === SERVICE_WORKER) continue;
          version.update(filename).update(output.type === "chunk" ? output.code : output.source);
        }
        for (const path of STATIC_FILES) version.update(await readFile(path));
        const worker = bundle[SERVICE_WORKER];
        if (!worker || worker.type !== "chunk")
          throw new Error("The offline worker was not built.");
        version.update(worker.code);
        worker.code = worker.code
          .replaceAll("__RETROVE_ASSETS__", JSON.stringify(assets))
          .replaceAll("__RETROVE_KEPT__", JSON.stringify(kept))
          .replaceAll("__RETROVE_VERSION__", JSON.stringify(version.digest("hex")));
        this.emitFile({ type: "asset", fileName: SOURCE_ARCHIVE, source: sourceArchive() });
        this.emitFile({
          type: "asset",
          fileName: "_headers",
          source: headersFile(),
        });
      },
    },
  };
}
