import { Argument } from "../../objc/host";
import { BundleKey } from "../bundle";
import { BUNDLE_CLASS, BundleState } from "./bundle-state";
import { installBundleLoading } from "./install-bundle-loading";
import { isSystemBundle } from "./system-bundles";
import { installBundleResources } from "./install-bundle-resources";
import type { FoundationContext } from "./types";

const CPU_TYPE_ARM = 12;
const PRINCIPAL_CLASS_KEY = "NSPrincipalClass";
const RECEIPT_PATH = "StoreKit/receipt";
const FOLDERS = [
  ["privateFrameworksPath", "privateFrameworksURL", "Frameworks"],
  ["sharedFrameworksPath", "sharedFrameworksURL", "SharedFrameworks"],
  ["sharedSupportPath", "sharedSupportURL", "SharedSupport"],
  ["builtInPlugInsPath", "builtInPlugInsURL", "PlugIns"],
] as const;

/** NSBundle for directories of the guest file system: the app, and bundles inside it. */
export function installBundles(ctx: FoundationContext): void {
  const state = new BundleState(ctx);
  installBundleLookup(ctx, state);
  installBundlePaths(ctx, state);
  installBundleInfo(ctx, state);
  installBundleLoading(ctx, state);
  installBundleResources(ctx, state);
}

function installBundleLookup(ctx: FoundationContext, state: BundleState): void {
  const { method, h, destroy } = ctx;
  const main = async (): Promise<number> => {
    const bundle = await ctx.send(h.classPointer(BUNDLE_CLASS), "mainBundle");
    const pointer = typeof bundle === "number" ? bundle : 0;
    if (pointer && state.known(state.mainPath) === undefined)
      state.register(pointer, state.mainPath);
    return pointer;
  };
  const existing = async (path: string): Promise<number> => {
    await main();
    return state.known(path) ?? 0;
  };
  /** The path of a file URL, or undefined for any other URL. */
  const urlPath = async (url: number): Promise<string | undefined> => {
    if (!url || !(await ctx.send(url, "isFileURL"))) return undefined;
    const path = await ctx.send(url, "path");
    return typeof path === "number" && path ? state.trimmed(ctx.text(path)) : undefined;
  };
  const directory = async (path: string | undefined): Promise<string | undefined> =>
    path?.startsWith("/") && (isSystemBundle(path) || (await state.isDirectory(path)))
      ? path
      : undefined;
  const create = async (path: string | undefined, self?: number): Promise<number> => {
    const found = path ? await existing(path) : 0;
    if (found) {
      if (self) destroy(self);
      return found;
    }
    const folder = await directory(path);
    if (!folder) {
      if (self) destroy(self);
      return 0;
    }
    const instance = self ?? ctx.alloc(h.classPointer(BUNDLE_CLASS));
    state.register(instance, folder);
    return instance;
  };
  const textPath = (pointer: number) => (pointer ? state.trimmed(ctx.text(pointer)) : undefined);
  method(BUNDLE_CLASS, true, "bundleWithPath:", (_, args) =>
    create(textPath(args(Argument.First))),
  );
  method(BUNDLE_CLASS, true, "bundleWithURL:", async (_, args) =>
    create(await urlPath(args(Argument.First))),
  );
  method(BUNDLE_CLASS, false, "initWithPath:", (self, args) =>
    create(textPath(args(Argument.First)), self),
  );
  method(BUNDLE_CLASS, false, "initWithURL:", async (self, args) =>
    create(await urlPath(args(Argument.First)), self),
  );
  method(BUNDLE_CLASS, true, "bundleWithIdentifier:", async (_, args) => {
    const wanted = args(Argument.First) ? ctx.text(args(Argument.First)) : undefined;
    await main();
    for (const [path, pointer] of state.entries())
      if (wanted !== undefined && (await state.infoString(path, BundleKey.Identifier)) === wanted)
        return pointer;
    return 0;
  });
  method(BUNDLE_CLASS, true, "allBundles", async () => {
    await main();
    return ctx.autorelease(ctx.array(state.all((path) => !isSystemBundle(path))));
  });
  method(BUNDLE_CLASS, true, "allFrameworks", () =>
    ctx.autorelease(ctx.array(state.all(isSystemBundle))),
  );
}

function installBundlePaths(ctx: FoundationContext, state: BundleState): void {
  const { method, h, string } = ctx;
  const fileURL = (path: string, directory: boolean) =>
    h.url(h.fileURL(directory ? `${path}/` : path));
  for (const name of ["bundlePath", "resourcePath"])
    method(BUNDLE_CLASS, false, name, (self) => string(state.pathOf(self)));
  for (const name of ["bundleURL", "resourceURL"])
    method(BUNDLE_CLASS, false, name, (self) => fileURL(state.pathOf(self), true));
  const executable = async (self: number): Promise<string | undefined> => {
    const path = state.pathOf(self);
    if (state.isMain(path)) return `/${ctx.ipa.executablePath}`;
    const name = await state.infoString(path, BundleKey.Executable);
    return name ? `${path}/${name}` : undefined;
  };
  method(BUNDLE_CLASS, false, "executablePath", async (self) => {
    const path = await executable(self);
    return path ? string(path) : 0;
  });
  method(BUNDLE_CLASS, false, "executableURL", async (self) => {
    const path = await executable(self);
    return path ? fileURL(path, false) : 0;
  });
  method(BUNDLE_CLASS, false, "executableArchitectures", () =>
    h.property([h.number(CPU_TYPE_ARM)]),
  );
  const auxiliary = (self: number, name: number): string | undefined => {
    const path = name ? `${state.pathOf(self)}/${ctx.text(name)}` : undefined;
    return path && ctx.ipa.has(state.relative(path)) ? path : undefined;
  };
  method(BUNDLE_CLASS, false, "pathForAuxiliaryExecutable:", (self, args) => {
    const path = auxiliary(self, args(Argument.First));
    return path ? string(path) : 0;
  });
  method(BUNDLE_CLASS, false, "URLForAuxiliaryExecutable:", (self, args) => {
    const path = auxiliary(self, args(Argument.First));
    return path ? fileURL(path, false) : 0;
  });
  method(BUNDLE_CLASS, false, "appStoreReceiptURL", (self) =>
    fileURL(`${state.pathOf(self)}/${RECEIPT_PATH}`, false),
  );
  for (const [pathName, urlName, folder] of FOLDERS) {
    const present = async (self: number): Promise<string | undefined> => {
      const path = `${state.pathOf(self)}/${folder}`;
      return (await state.isDirectory(path)) ? path : undefined;
    };
    method(BUNDLE_CLASS, false, pathName, async (self) => {
      const path = await present(self);
      return path ? string(path) : 0;
    });
    method(BUNDLE_CLASS, false, urlName, async (self) => {
      const path = await present(self);
      return path ? fileURL(path, true) : 0;
    });
  }
}

function installBundleInfo(ctx: FoundationContext, state: BundleState): void {
  const { method, h, string } = ctx;
  method(BUNDLE_CLASS, false, "infoDictionary", async (self) =>
    h.property(await state.info(state.pathOf(self))),
  );
  method(BUNDLE_CLASS, false, "objectForInfoDictionaryKey:", async (self, args) =>
    h.property((await state.info(state.pathOf(self)))[ctx.text(args(Argument.First))]),
  );
  method(BUNDLE_CLASS, false, "bundleIdentifier", async (self) => {
    const identifier = (await state.info(state.pathOf(self)))[BundleKey.Identifier];
    if (!identifier) return 0;
    return string(typeof identifier === "string" ? identifier : JSON.stringify(identifier));
  });
  method(BUNDLE_CLASS, false, "developmentLocalization", async (self) => {
    const region = await state.developmentRegion(state.pathOf(self));
    return region ? string(region) : 0;
  });
  method(BUNDLE_CLASS, false, "principalClass", async (self) => {
    const name = await state.infoString(state.pathOf(self), PRINCIPAL_CLASS_KEY);
    return name ? (ctx.names.get(name) ?? 0) : 0;
  });
  method(BUNDLE_CLASS, false, "classNamed:", (self, args) => {
    const path = state.pathOf(self),
      name = ctx.text(args(Argument.First));
    if (state.isMain(path)) return ctx.names.get(name) ?? 0;
    return isSystemBundle(path) ? ctx.loadClass(name) : 0;
  });
}
