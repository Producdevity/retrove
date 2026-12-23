import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { ownedErrors } from "./owned-error";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

type Functions = Record<string, CoreFoundationFunction>;
const BUNDLE_CLASS = "NSBundle";
const { First, Second, Third } = Argument;

/** The code of bundles: that of the app and of the system is loaded, that of others is not. */
export function bundleCodeFunctions(host: CoreFoundationHost): Functions {
  const withError = ownedErrors(host);
  const load = (bundle: number, selector: string, output: number): Promise<number> =>
    withError(output, async (error) => Number(Boolean(await host.send(bundle, selector, [error]))));
  const symbol = async (bundle: number, name: number): Promise<number> => {
    if (!name || !(await host.send(bundle, "isLoaded"))) return 0;
    const main = await host.send(classPointer(host, BUNDLE_CLASS), "mainBundle");
    return host.symbol(`_${host.text(name)}`, bundle === main ? "app" : "system");
  };
  const one: CoreFoundationFunction = (a) => symbol(a(First), a(Second));
  const several: CoreFoundationFunction = async (a) => {
    for (const [index, name] of host.items(a(Second)).entries())
      host.write(a(Third) + index * WORD_BYTES, await symbol(a(First), name));
  };
  return {
    _CFBundleGetFunctionPointerForName: one,
    _CFBundleGetFunctionPointersForNames: several,
    _CFBundleGetDataPointerForName: one,
    _CFBundleGetDataPointersForNames: several,
    _CFBundleLoadExecutable: (a) => load(a(First), "loadAndReturnError:", 0),
    _CFBundleLoadExecutableAndReturnError: (a) => load(a(First), "loadAndReturnError:", a(Second)),
    _CFBundlePreflightExecutable: (a) => load(a(First), "preflightAndReturnError:", a(Second)),
    _CFBundleUnloadExecutable: async (a) => {
      await host.send(a(First), "unload");
    },
    ...directoryFunctions(host),
  };
}

/** The functions that look at bundles by the URL of their directory. */
function directoryFunctions(host: CoreFoundationHost): Functions {
  const tools = bridge(host);
  const bundle = tools.cls(BUNDLE_CLASS);
  const bundleAt = async (url: number): Promise<number> =>
    url ? tools.pointer(await host.send(bundle, "bundleWithURL:", [url])) : 0;
  return {
    _CFBundleCopyInfoDictionaryInDirectory: async (a) => {
      const found = await bundleAt(a(First));
      return found ? tools.copy(found, "infoDictionary") : 0;
    },
    _CFBundleCopyExecutableArchitecturesForURL: async (a) => {
      const found = await bundleAt(a(First));
      const code = found ? await host.send(found, "executablePath") : 0;
      return code ? tools.copy(found, "executableArchitectures") : 0;
    },
    _CFBundleCreateBundlesFromDirectory: async (a) => {
      if (allocatorDenied(host, a(First))) return 0;
      const manager = tools.pointer(await host.send(tools.cls("NSFileManager"), "defaultManager"));
      const urls = tools.pointer(
        await host.send(
          manager,
          "contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:",
          [a(Second), 0, 0, 0],
        ),
      );
      const suffix = a(Third) ? `.${host.text(a(Third))}/` : "/";
      const found: number[] = [];
      for (const url of urls ? host.items(urls) : []) {
        const address = tools.pointer(await host.send(url, "absoluteString"));
        const each = host.text(address).endsWith(suffix) ? await bundleAt(url) : 0;
        if (each) found.push(each);
      }
      return host.array(found);
    },
  };
}
