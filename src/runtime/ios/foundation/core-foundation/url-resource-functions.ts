import { bridge } from "./bridge";
import { ownedErrors } from "./owned-error";
import { allocatorDenied } from "./allocator";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Arguments = (index: number) => number;
type Functions = Record<string, CoreFoundationFunction>;
/** Sends a message that ends in an error output, and gives its answer as a Boolean. */
type Flag = (self: number, selector: string, args: number[], output: number) => Promise<number>;
const URL_CLASS = "NSURL";
const { First, Second, Third, Fourth, Fifth, Sixth } = Argument;
/** CFURLCreateByResolvingBookmarkData takes one argument more than the others. */
const BOOKMARK_ERROR = 6;

/** The resource properties of files, which are the resource values of NSURL. */
export function urlResourceFunctions(host: CoreFoundationHost): Functions {
  const tools = bridge(host),
    withError = ownedErrors(host);
  const flag: Flag = (url, selector, args, output) =>
    withError(output, async (error) =>
      Number(Boolean(await host.send(url, selector, [...args, error]))),
    );
  const forget =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      await host.send(a(First), selector, [a(Second)]);
    };
  return {
    _CFURLCopyResourcePropertyForKey: (a) =>
      withError(a(Fourth), async (error) => {
        const found = await host.send(a(First), "getResourceValue:forKey:error:", [
          a(Third),
          a(Second),
          error,
        ]);
        if (!found) return 0;
        const value = host.read(a(Third));
        if (value) host.retain(value);
        return 1;
      }),
    _CFURLCopyResourcePropertiesForKeys: (a) =>
      withError(a(Third), (error) =>
        tools.copy(a(First), "resourceValuesForKeys:error:", [a(Second), error]),
      ),
    _CFURLSetResourcePropertyForKey: (a) =>
      flag(a(First), "setResourceValue:forKey:error:", [a(Third), a(Second)], a(Fourth)),
    _CFURLSetResourcePropertiesForKeys: (a) =>
      flag(a(First), "setResourceValues:error:", [a(Second)], a(Third)),
    _CFURLResourceIsReachable: (a) =>
      flag(a(First), "checkResourceIsReachableAndReturnError:", [], a(Second)),
    _CFURLClearResourcePropertyCache: forget("removeAllCachedResourceValues"),
    _CFURLClearResourcePropertyCacheForKey: forget("removeCachedResourceValueForKey:"),
    _CFURLSetTemporaryResourcePropertyForKey: async (a) => {
      await host.send(a(First), "setTemporaryResourceValue:forKey:", [a(Third), a(Second)]);
    },
    _CFURLIsFileReferenceURL: (a) => host.send(a(First), "isFileReferenceURL"),
    _CFURLCreateFileReferenceURL: referenceMaker("fileReferenceURL"),
    _CFURLCreateFilePathURL: referenceMaker("filePathURL"),
    // An FSRef comes from the File Manager of the Mac, which iOS does not have.
    _CFURLCreateFromFSRef: () => 0,
    _CFURLGetFSRef: () => 0,
    ...bookmarkFunctions(host, flag),
  };

  /** Only a file that exists has a file reference or path URL; the error tells what is missing. */
  function referenceMaker(selector: string): CoreFoundationFunction {
    return async (a) => {
      if (allocatorDenied(host, a(First))) return 0;
      const reachable = await flag(
        a(Second),
        "checkResourceIsReachableAndReturnError:",
        [],
        a(Third),
      );
      return reachable ? tools.copy(a(Second), selector) : 0;
    };
  }
}

function bookmarkFunctions(host: CoreFoundationHost, flag: Flag): Functions {
  const tools = bridge(host),
    withError = ownedErrors(host);
  const url = tools.cls(URL_CLASS);
  const values = (keys: number, bookmark: number) =>
    tools.copy(url, "resourceValuesForKeys:fromBookmarkData:", [keys, bookmark]);
  return {
    _CFURLCreateBookmarkData: (a: Arguments) =>
      withError(a(Sixth), (error) =>
        tools.copy(
          a(Second),
          "bookmarkDataWithOptions:includingResourceValuesForKeys:relativeToURL:error:",
          [a(Third), a(Fourth), a(Fifth), error],
        ),
      ),
    _CFURLCreateByResolvingBookmarkData: (a: Arguments) =>
      withError(a(BOOKMARK_ERROR), (error) =>
        tools.copy(
          url,
          "URLByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:",
          [a(Second), a(Third), a(Fourth), a(Sixth), error],
        ),
      ),
    _CFURLCreateResourcePropertiesForKeysFromBookmarkData: (a: Arguments) =>
      values(a(Second), a(Third)),
    _CFURLCreateResourcePropertyForKeyFromBookmarkData: async (a: Arguments) => {
      const keys = host.array([a(Second)]);
      const found = await values(keys, a(Third));
      await host.release(keys);
      if (!found) return 0;
      const value = tools.owned(await host.send(found, "objectForKey:", [a(Second)]));
      await host.release(found);
      return value;
    },
    _CFURLCreateBookmarkDataFromFile: (a: Arguments) =>
      withError(a(Third), (error) =>
        tools.copy(url, "bookmarkDataWithContentsOfURL:error:", [a(Second), error]),
      ),
    _CFURLWriteBookmarkDataToFile: (a: Arguments) =>
      flag(
        url,
        "writeBookmarkData:toURL:options:error:",
        [a(First), a(Second), a(Third)],
        a(Fourth),
      ),
  };
}
