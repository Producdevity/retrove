import { Argument, type GuestArguments } from "../../objc/host";
import { BundleKey } from "../bundle";
import { languageForms, lprojLocalizations, preferredLocalizations } from "../bundle-localizations";
import { findResource, findResources, type ResourceQuery } from "../bundle-resources";
import { bundleStrings, parseStringsTable } from "../localized-strings";
import { BUNDLE_CLASS, type BundleState } from "./bundle-state";
import type { FoundationContext } from "./types";

const DEFAULT_TABLE = "Localizable";
const INFO_STRINGS = { Name: "InfoPlist", Extension: "strings" } as const;

/** Resource lookup, localizations and string tables of a bundle. */
export function installBundleResources(ctx: FoundationContext, state: BundleState): void {
  const optional = (pointer: number): string | undefined =>
    pointer ? ctx.text(pointer) : undefined;
  const cached = new Map<string, Promise<string[]>>();
  const listLocalizations = async (path: string): Promise<string[]> => {
    const listed = lprojLocalizations((await state.files().list(path)) ?? []);
    const declared = (await state.info(path))[BundleKey.Localizations];
    const extra = Array.isArray(declared)
      ? declared.filter((name): name is string => typeof name === "string")
      : [];
    const all = [...new Set([...listed, ...extra])];
    const region = await state.developmentRegion(path);
    return all.length || region === undefined ? all : [region];
  };
  const localizationsOf = (path: string): Promise<string[]> => {
    const known = cached.get(path);
    if (known) return known;
    const listing = listLocalizations(path);
    cached.set(path, listing);
    return listing;
  };
  const preferredOf = async (path: string): Promise<string[]> =>
    preferredLocalizations(
      await localizationsOf(path),
      ctx.h.languages(),
      await state.developmentRegion(path),
    );
  ctx.method(BUNDLE_CLASS, false, "localizations", async (self) =>
    ctx.h.property(await localizationsOf(state.pathOf(self))),
  );
  ctx.method(BUNDLE_CLASS, false, "preferredLocalizations", async (self) =>
    ctx.h.property(await preferredOf(state.pathOf(self))),
  );
  installLookups(ctx, state, preferredOf, optional);
  installClassLookups(ctx, state, optional);
  installLocalizedStrings(ctx, state, preferredOf);
}

type Preferred = (path: string) => Promise<string[]>;
type Optional = (pointer: number) => string | undefined;

function installLookups(
  ctx: FoundationContext,
  state: BundleState,
  preferredOf: Preferred,
  optional: Optional,
): void {
  const { method, h, string } = ctx;
  const files = state.files();
  const query = (
    self: number,
    parts: Pick<ResourceQuery, "name" | "extension" | "directory" | "localization">,
  ): ResourceQuery => {
    const root = state.pathOf(self);
    return { root, ...parts, preferred: () => preferredOf(root) };
  };
  const urlOf = (path: string) => h.url(h.fileURL(path));
  const one = async (self: number, args: GuestArguments, layout: Layout) => {
    const name = optional(args(Argument.First));
    const found = await findResource(files, query(self, layout(args, name)));
    return found;
  };
  const many = async (self: number, args: GuestArguments, layout: Layout) =>
    findResources(files, query(self, layout(args, undefined)));
  const plain: Layout = (a, name) => ({ name, extension: optional(a(Argument.Second)) });
  const directory: Layout = (a, name) => ({
    ...plain(a, name),
    directory: optional(a(Argument.Third)),
  });
  const localized: Layout = (a, name) => ({
    ...directory(a, name),
    localization: optional(a(Argument.Fourth)),
  });
  const forms: readonly (readonly [string, string, Layout])[] = [
    ["pathForResource:ofType:", "URLForResource:withExtension:", plain],
    [
      "pathForResource:ofType:inDirectory:",
      "URLForResource:withExtension:subdirectory:",
      directory,
    ],
    [
      "pathForResource:ofType:inDirectory:forLocalization:",
      "URLForResource:withExtension:subdirectory:localization:",
      localized,
    ],
  ];
  for (const [pathSelector, urlSelector, layout] of forms) {
    method(BUNDLE_CLASS, false, pathSelector, async (self, args) => {
      const path = await one(self, args, layout);
      return path ? string(path) : 0;
    });
    method(BUNDLE_CLASS, false, urlSelector, async (self, args) => {
      const path = await one(self, args, layout);
      return path ? urlOf(path) : 0;
    });
  }
  const listForms = [
    ["pathsForResourcesOfType:inDirectory:", listLayout(optional, false), false],
    ["pathsForResourcesOfType:inDirectory:forLocalization:", listLayout(optional, true), false],
    ["URLsForResourcesWithExtension:subdirectory:", listLayout(optional, false), true],
    ["URLsForResourcesWithExtension:subdirectory:localization:", listLayout(optional, true), true],
  ] as const;
  for (const [selector, layout, urls] of listForms)
    method(BUNDLE_CLASS, false, selector, async (self, args) => {
      const paths = await many(self, args, layout);
      return ctx.autorelease(ctx.array(paths.map((path) => (urls ? urlOf(path) : string(path)))));
    });
}

type Layout = (
  args: GuestArguments,
  name: string | undefined,
) => Pick<ResourceQuery, "name" | "extension" | "directory" | "localization">;

function listLayout(optional: Optional, localized: boolean): Layout {
  return (args) => ({
    extension: optional(args(Argument.First)),
    directory: optional(args(Argument.Second)),
    localization: localized ? optional(args(Argument.Third)) : undefined,
  });
}

/** The class forms: the directory argument is itself the bundle's path. */
function installClassLookups(ctx: FoundationContext, state: BundleState, optional: Optional): void {
  const { method, h, string } = ctx;
  const files = state.files();
  const rootQuery = (
    root: string,
    parts: Pick<ResourceQuery, "name" | "extension" | "directory">,
  ): ResourceQuery => ({
    root: state.trimmed(root),
    ...parts,
    preferred: () => Promise.resolve(h.languages().flatMap(languageForms)),
  });
  const bundleRoot = async (url: number): Promise<string | undefined> => {
    if (!url || !(await ctx.send(url, "isFileURL"))) return undefined;
    const path = await ctx.send(url, "path");
    return typeof path === "number" && path ? ctx.text(path) : undefined;
  };
  method(BUNDLE_CLASS, true, "pathForResource:ofType:inDirectory:", async (_, args) => {
    const root = optional(args(Argument.Third));
    if (!root) return 0;
    const found = await findResource(
      files,
      rootQuery(root, {
        name: optional(args(Argument.First)),
        extension: optional(args(Argument.Second)),
      }),
    );
    return found ? string(found) : 0;
  });
  method(BUNDLE_CLASS, true, "pathsForResourcesOfType:inDirectory:", async (_, args) => {
    const root = optional(args(Argument.Second));
    if (!root) return 0;
    const found = await findResources(
      files,
      rootQuery(root, { extension: optional(args(Argument.First)) }),
    );
    return ctx.autorelease(ctx.array(found.map((path) => string(path))));
  });
  method(
    BUNDLE_CLASS,
    true,
    "URLForResource:withExtension:subdirectory:inBundleWithURL:",
    async (_, args) => {
      const root = await bundleRoot(args(Argument.Fourth));
      if (!root) return 0;
      const found = await findResource(
        files,
        rootQuery(root, {
          name: optional(args(Argument.First)),
          extension: optional(args(Argument.Second)),
          directory: optional(args(Argument.Third)),
        }),
      );
      return found ? h.url(h.fileURL(found)) : 0;
    },
  );
  method(
    BUNDLE_CLASS,
    true,
    "URLsForResourcesWithExtension:subdirectory:inBundleWithURL:",
    async (_, args) => {
      const root = await bundleRoot(args(Argument.Third));
      if (!root) return 0;
      const found = await findResources(
        files,
        rootQuery(root, {
          extension: optional(args(Argument.First)),
          directory: optional(args(Argument.Second)),
        }),
      );
      return ctx.autorelease(ctx.array(found.map((path) => h.url(h.fileURL(path)))));
    },
  );
  installPreferredLocalizations(ctx);
}

function installPreferredLocalizations(ctx: FoundationContext): void {
  const names = (array: number): string[] => (array ? ctx.items(array).map(ctx.text) : []);
  ctx.method(BUNDLE_CLASS, true, "preferredLocalizationsFromArray:", (_, args) =>
    ctx.h.property(
      preferredLocalizations(names(args(Argument.First)), ctx.h.languages(), undefined),
    ),
  );
  ctx.method(BUNDLE_CLASS, true, "preferredLocalizationsFromArray:forPreferences:", (_, args) => {
    const preferences = args(Argument.Second) ? names(args(Argument.Second)) : ctx.h.languages();
    return ctx.h.property(
      preferredLocalizations(names(args(Argument.First)), preferences, undefined),
    );
  });
}

function installLocalizedStrings(
  ctx: FoundationContext,
  state: BundleState,
  preferredOf: Preferred,
): void {
  const tables = new Map<string, ReturnType<typeof bundleStrings>>();
  const stringsOf = async (path: string) => {
    const known = tables.get(path);
    if (known) return known;
    const created = bundleStrings({
      info: await state.info(path),
      bundlePath: state.relative(path),
      has: ctx.ipa.has,
      read: ctx.ipa.read,
    });
    tables.set(path, created);
    return created;
  };
  ctx.method(BUNDLE_CLASS, false, "localizedStringForKey:value:table:", async (self, args) => {
    const [key, fallback, table] = [
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
    ];
    if (!key) return 0;
    const localized = await stringsOf(state.pathOf(self));
    const result = await localized(ctx.text(key), (table && ctx.text(table)) || DEFAULT_TABLE);
    return result === undefined
      ? ctx.autorelease(ctx.retain(fallback && ctx.text(fallback) ? fallback : key))
      : ctx.string(result);
  });
  ctx.method(BUNDLE_CLASS, false, "localizedInfoDictionary", async (self) => {
    const path = state.pathOf(self);
    const found = await findResource(state.files(), {
      root: path,
      name: INFO_STRINGS.Name,
      extension: INFO_STRINGS.Extension,
      preferred: () => preferredOf(path),
    });
    if (!found || !ctx.ipa.has(state.relative(found))) return 0;
    const table = parseStringsTable(await ctx.ipa.read(state.relative(found)));
    return ctx.h.property(Object.fromEntries(table));
  });
}
