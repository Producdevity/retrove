import { parsePlist } from "../../../formats/plist/index";
import type { PlistValue } from "../../../formats/plist/index";
import { CompiledModel } from "./compiled";
import type { ModelObjects } from "./objects";
import type { ModelState } from "./state";

const VERSION_INFO = "VersionInfo.plist";
const EXTENSION = { Model: ".mom", Bundle: ".momd" } as const;
const InfoKey = {
  Hashes: "NSManagedObjectModel_VersionHashes",
  Current: "NSManagedObjectModel_CurrentVersionName",
} as const;

export type ReadFile = (path: string) => Promise<Uint8Array | undefined>;
interface VersionInfo {
  readonly current: string | undefined;
  readonly versions: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
}
const isDictionary = (value: unknown): value is Record<string, PlistValue> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Uint8Array) &&
  !(value instanceof Date);
const lastPart = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));

export const hashEntries = (value: unknown): Map<string, Uint8Array> =>
  new Map(
    isDictionary(value)
      ? Object.entries(value).flatMap(([name, hash]) =>
          hash instanceof Uint8Array ? [[name, hash] as const] : [],
        )
      : [],
  );

/** Reads compiled models from .mom files and .momd folders. */
export class ModelFiles {
  constructor(
    private readonly objects: ModelObjects,
    private readonly readFile: ReadFile,
  ) {}
  async #versions(folder: string): Promise<VersionInfo | undefined> {
    const bytes = await this.readFile(`${folder}/${VERSION_INFO}`);
    const info = bytes && parsePlist(bytes);
    if (!isDictionary(info)) return undefined;
    const current = info[InfoKey.Current],
      hashes = info[InfoKey.Hashes];
    return {
      current: typeof current === "string" ? current : undefined,
      versions: new Map(
        isDictionary(hashes)
          ? Object.entries(hashes).map(([name, entities]) => [name, hashEntries(entities)])
          : [],
      ),
    };
  }
  async #read(path: string, info: VersionInfo | undefined): Promise<ModelState | undefined> {
    const bytes = await this.readFile(path);
    if (!bytes) return undefined;
    const model = await new CompiledModel(this.objects, bytes).read();
    const version = lastPart(path).slice(0, -EXTENSION.Model.length);
    for (const [name, hash] of info?.versions.get(version) ?? []) model.hashes.set(name, hash);
    return model;
  }
  /** The model at a path: a .mom file, or the current version of a .momd folder. */
  async load(path: string): Promise<ModelState | undefined> {
    const trimmed = path.replace(/\/+$/u, "");
    if (!trimmed.endsWith(EXTENSION.Bundle)) {
      const folder = folderOf(trimmed);
      const info = folder.endsWith(EXTENSION.Bundle) ? await this.#versions(folder) : undefined;
      return this.#read(trimmed, info);
    }
    const info = await this.#versions(trimmed);
    const [only] = info?.versions.keys() ?? [];
    const name = info?.current ?? only ?? lastPart(trimmed).slice(0, -EXTENSION.Bundle.length);
    return this.#read(`${trimmed}/${name}${EXTENSION.Model}`, info);
  }
  /** Every version a .momd folder holds. */
  async versions(folder: string): Promise<ModelState[]> {
    const trimmed = folder.replace(/\/+$/u, ""),
      info = await this.#versions(trimmed),
      models: ModelState[] = [];
    for (const name of info?.versions.keys() ?? []) {
      const model = await this.#read(`${trimmed}/${name}${EXTENSION.Model}`, info);
      if (model) models.push(model);
    }
    return models;
  }
}
