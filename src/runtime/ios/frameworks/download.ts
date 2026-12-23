import { DownloadError } from "../../../pwa/kept-files";
import type { DemandedFramework, FrameworkModule } from "./framework";

/** The address in the text of a built `() => import("./framework-name-hash.js")`. */
const IMPORTED = /\bimport\(\s*["'`]([^"'`]+)["'`]/u;
let attempts = 0;

function isFrameworkModule(module: unknown): module is FrameworkModule {
  return (
    typeof module === "object" &&
    module !== null &&
    "install" in module &&
    typeof module.install === "function"
  );
}
/** Another address for the module that `load` imports, since WebKit remembers a failed one. */
export function freshAddress(load: DemandedFramework["load"], base: string): string | undefined {
  const [, address] = IMPORTED.exec(String(load)) ?? [];
  if (!address) return undefined;
  const url = new URL(address, base);
  url.searchParams.set("attempt", String(++attempts));
  return url.href;
}
async function loadAfresh(load: DemandedFramework["load"]): Promise<FrameworkModule> {
  const address = freshAddress(load, import.meta.url);
  if (!address) return load();
  const module: unknown = await import(/* @vite-ignore */ address);
  if (!isFrameworkModule(module)) throw new TypeError(`${address} is no framework.`);
  return module;
}

/** Loads the module of a framework, with one more try after a failure. */
export async function download({ name, load }: DemandedFramework): Promise<FrameworkModule> {
  try {
    return await load();
  } catch {
    try {
      return await loadAfresh(load);
    } catch (cause) {
      throw new DownloadError(
        `Could not download ${name}, which this app needs. Check your connection, then try again.`,
        { cause },
      );
    }
  }
}
