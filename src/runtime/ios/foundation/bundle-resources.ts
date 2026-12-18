import { BASE_LOCALIZATION, LPROJ_SUFFIX } from "./bundle-localizations";

const EXTENSION_SEPARATOR = ".";
const SEPARATOR = "/";
/** Resource types that are directories inside a bundle. */
const DIRECTORY_EXTENSIONS: ReadonlySet<string> = new Set([
  "bundle",
  "framework",
  "plugin",
  "lproj",
]);

export interface BundleFiles {
  /** Whether a regular file exists at the absolute guest path. */
  file(path: string): boolean;
  /** Whether anything, including a directory, exists there. */
  exists(path: string): Promise<boolean>;
  /** The names in a directory, or undefined when it cannot be listed. */
  list(path: string): Promise<string[] | undefined>;
}
export interface ResourceQuery {
  readonly root: string;
  readonly name?: string | undefined;
  readonly extension?: string | undefined;
  readonly directory?: string | undefined;
  /** Only this localization is searched, as for forLocalization:. */
  readonly localization?: string | undefined;
  /** Preferred localizations, best first; only asked for when the plain folder has no match. */
  readonly preferred: () => Promise<readonly string[]>;
}

function join(...parts: readonly (string | undefined)[]): string {
  return parts
    .filter((part): part is string => Boolean(part))
    .map((part, index) => (index ? part.replace(/^\/+|\/+$/gu, "") : part.replace(/\/+$/u, "")))
    .join(SEPARATOR);
}

/** The folders a resource may live in: the plain one first, then each localization's. */
async function* resourceFolders(query: ResourceQuery): AsyncGenerator<string> {
  const subdirectory = query.directory?.replace(/^\/+|\/+$/gu, "");
  const localized = (name: string) => join(query.root, `${name}${LPROJ_SUFFIX}`, subdirectory);
  if (query.localization !== undefined) {
    yield localized(query.localization);
    return;
  }
  yield join(query.root, subdirectory);
  for (const name of [...(await query.preferred()), BASE_LOCALIZATION]) yield localized(name);
}

function filename(query: ResourceQuery): string | undefined {
  if (!query.name) return undefined;
  return query.extension ? `${query.name}${EXTENSION_SEPARATOR}${query.extension}` : query.name;
}

function hasExtension(entry: string, extension: string | undefined): boolean {
  if (!extension) return !entry.endsWith(LPROJ_SUFFIX);
  return entry.endsWith(`${EXTENSION_SEPARATOR}${extension}`);
}

/** The first matching file, like pathForResource:ofType:inDirectory:forLocalization:. */
export async function findResource(
  files: BundleFiles,
  query: ResourceQuery,
): Promise<string | undefined> {
  const file = filename(query);
  if (file === undefined) return (await findResources(files, query))[0];
  const directory = Boolean(query.extension && DIRECTORY_EXTENSIONS.has(query.extension));
  for await (const folder of resourceFolders(query)) {
    const path = join(folder, file);
    if (files.file(path) || (directory && (await files.exists(path)))) return path;
  }
  return undefined;
}

/** Every file of the type across the folders, like pathsForResourcesOfType:inDirectory:. */
export async function findResources(files: BundleFiles, query: ResourceQuery): Promise<string[]> {
  const found: string[] = [];
  for await (const folder of resourceFolders(query)) {
    const names = (await files.list(folder)) ?? [];
    for (const name of names.toSorted())
      if (hasExtension(name, query.extension)) found.push(join(folder, name));
  }
  return found;
}
