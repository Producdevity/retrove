import { compatibility } from "../runtime/ios/coverage/compatibility";
import { ApiKind, type ApiItem } from "../runtime/ios/coverage/report";
import type { ApiUsage, UsedSymbol } from "../runtime/ios/coverage/usage";
import type { ApiLists } from "./api-lists";
import { MissingKind, type GameApis, type MissingItem } from "./model";

const FRAMEWORK = /\/([^/]+)\.framework\//u;
const LIBRARY = /([^/]+?)(?:\.dylib)?$/u;
/** Libraries iOS provides; any other path is a library inside the app. */
const SYSTEM_PATH = /^\/(?:usr\/lib|System\/Library)\//u;
const NO_LIBRARY = "library not recorded";
const PLAIN_KINDS = {
  [ApiKind.Class]: MissingKind.Class,
  [ApiKind.Method]: MissingKind.Selector,
  [ApiKind.Function]: MissingKind.Function,
  [ApiKind.Constant]: MissingKind.Constant,
} as const;

/** A library's own name, which keeps libstdc++ apart from libc++ and the C library. */
export function libraryLabel(path: string | null): string {
  if (path === null) return NO_LIBRARY;
  return FRAMEWORK.exec(path)?.[1] ?? LIBRARY.exec(path)?.[1] ?? path;
}
export function isEmbedded(path: string | null): path is string {
  return path !== null && !SYSTEM_PATH.test(path);
}

function describe(
  item: ApiItem,
  framework: string,
  owner: string,
  usage: ApiUsage,
  lists: ApiLists,
  libraries: ReadonlyMap<string, string | null>,
): MissingItem {
  const { kind, name } = item;
  if (kind === ApiKind.Method) {
    const classes = lists.index.owners(name, usage.libraries).map(({ className }) => className);
    return {
      kind: MissingKind.Selector,
      name,
      framework,
      classes: [...new Set([owner, ...classes])],
    };
  }
  if (kind !== ApiKind.Class && !lists.listed.has(name))
    return {
      kind: MissingKind.Unlisted,
      name,
      framework: libraryLabel(libraries.get(name) ?? null),
    };
  return { kind: PLAIN_KINDS[kind], name, framework };
}

/** The iOS APIs `usage` refers to that Retrove lacks. */
export function missingApis(lists: ApiLists, usage: ApiUsage): GameApis {
  const system = ({ library }: UsedSymbol): boolean => !isEmbedded(library);
  const fromSystem = {
    ...usage,
    classes: usage.classes.filter(system),
    symbols: usage.symbols.filter(system),
  };
  const libraries = new Map(
    fromSystem.symbols.map(({ name, library }) => [name.replace(/^_/u, ""), library]),
  );
  const { frameworks, uncertain, unidentified } = compatibility(
    lists.reference,
    lists.surface,
    fromSystem,
  );
  const required: MissingItem[] = [],
    optional: MissingItem[] = [];
  for (const { name: framework, sections } of frameworks)
    for (const { name: owner, items } of sections)
      for (const item of items)
        if (!item.implemented)
          (item.optional ? optional : required).push(
            describe(item, framework, owner, usage, lists, libraries),
          );
  return { required, optional, uncertain, unidentified };
}
