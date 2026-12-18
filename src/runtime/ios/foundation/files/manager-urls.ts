import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";
import { SEARCH_DIRECTORIES, USER_DOMAIN } from "./manager-paths";

const MANAGER = "NSFileManager";
const URL_CLASS = "NSURL";
/** NSDirectoryEnumerationSkipsHiddenFiles. */
const SKIPS_HIDDEN_FILES = 4;
const HIDDEN_PREFIX = ".";
const CocoaError = { NoSuchFile: 4, ReadUnsupportedScheme: 262, FeatureUnsupported: 3328 } as const;
const IGNORED_ATTRIBUTE_ARGUMENT = 0;

/** URL variants of the path methods, and the iCloud calls a device without an account answers. */
export function installManagerUrls(files: HostFiles): void {
  const { host } = files;
  const { method } = host;
  const fail = (output: number, code: number): number => {
    if (output) host.write(output, files.makeError(code, ErrorDomain.Cocoa));
    return 0;
  };
  /** The NSString path of a file URL, or 0 after reporting why there is none. */
  const pathOf = async (url: number, output: number): Promise<number> => {
    if (url && (await host.send(url, "isFileURL"))) return files.sendNumber(url, "path");
    fail(output, CocoaError.ReadUnsupportedScheme);
    return 0;
  };
  const fileURL = (path: string, directory: boolean) =>
    files.sendNumber(files.className(URL_CLASS), "fileURLWithPath:isDirectory:", [
      host.string(path),
      Number(directory),
    ]);
  method(
    MANAGER,
    false,
    "contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:",
    async (_, args) => {
      const error = args(Argument.Fourth);
      const path = await pathOf(args(Argument.First), error);
      if (!path) return 0;
      const entries = await files.listDirectory(host.text(path));
      if (!entries) return files.failure(error);
      const skipHidden = args(Argument.Third) & SKIPS_HIDDEN_FILES;
      const urls: number[] = [];
      for (const entry of entries)
        if (!skipHidden || !entry.name.startsWith(HIDDEN_PREFIX))
          urls.push(
            await fileURL(`${host.text(path).replace(/\/+$/u, "")}/${entry.name}`, entry.directory),
          );
      return host.autorelease(host.array(urls));
    },
  );
  installCopyAndCreate(files, pathOf);
  installDirectoryLookup(files, fileURL, fail);
  installReplace(files, pathOf);
  installUbiquity(files, fail);
}

function installReplace(
  files: HostFiles,
  pathOf: (url: number, output: number) => Promise<number>,
): void {
  const { host } = files;
  host.method(
    MANAGER,
    false,
    "replaceItemAtURL:withItemAtURL:backupItemName:options:resultingItemURL:error:",
    async (self, args) => {
      const error = args(Argument.Sixth);
      const original = await pathOf(args(Argument.First), error);
      const replacement = await pathOf(args(Argument.Second), error);
      if (!original || !replacement) return 0;
      const target = host.text(original);
      const backup = args(Argument.Third);
      if (await files.pathCall(target, (pointer) => files.stat(pointer, 0))) {
        const parent = target.slice(0, target.lastIndexOf("/") + 1);
        const destination = backup ? host.string(parent + host.text(backup)) : 0;
        const removed = destination
          ? await host.send(self, "moveItemAtPath:toPath:error:", [original, destination, error])
          : await host.send(self, "removeItemAtPath:error:", [original, error]);
        if (!removed) return 0;
      }
      if (!(await host.send(self, "moveItemAtPath:toPath:error:", [replacement, original, error])))
        return 0;
      const result = args(Argument.Fifth);
      if (result) host.write(result, args(Argument.First));
      return 1;
    },
  );
}

/** Without an iCloud account no item is ubiquitous and none can be made so. */
function installUbiquity(files: HostFiles, fail: (output: number, code: number) => number): void {
  const { host } = files;
  host.method(MANAGER, false, "isUbiquitousItemAtURL:", () => 0);
  host.method(MANAGER, false, "setUbiquitous:itemAtURL:destinationURL:error:", (_, args) =>
    fail(args(Argument.Fourth), CocoaError.FeatureUnsupported),
  );
  host.method(MANAGER, false, "startDownloadingUbiquitousItemAtURL:error:", (_, args) =>
    fail(args(Argument.Second), CocoaError.FeatureUnsupported),
  );
  host.method(MANAGER, false, "evictUbiquitousItemAtURL:error:", (_, args) =>
    fail(args(Argument.Second), CocoaError.FeatureUnsupported),
  );
  host.method(
    MANAGER,
    false,
    "URLForPublishingUbiquitousItemAtURL:expirationDate:error:",
    (_, args) => fail(args(Argument.Third), CocoaError.FeatureUnsupported),
  );
  host.method(MANAGER, false, "containerURLForSecurityApplicationGroupIdentifier:", () => 0);
}

type PathOf = (url: number, output: number) => Promise<number>;
type Fail = (output: number, code: number) => number;

function installCopyAndCreate(files: HostFiles, pathOf: PathOf): void {
  const { host } = files;
  host.method(MANAGER, false, "copyItemAtURL:toURL:error:", async (self, args) => {
    const error = args(Argument.Third);
    const from = await pathOf(args(Argument.First), error);
    const to = from && (await pathOf(args(Argument.Second), error));
    return to ? host.send(self, "copyItemAtPath:toPath:error:", [from, to, error]) : 0;
  });
  host.method(
    MANAGER,
    false,
    "createDirectoryAtURL:withIntermediateDirectories:attributes:error:",
    async (self, args) => {
      const error = args(Argument.Fourth);
      const path = await pathOf(args(Argument.First), error);
      return path
        ? host.send(self, "createDirectoryAtPath:withIntermediateDirectories:attributes:error:", [
            path,
            args(Argument.Second),
            args(Argument.Third),
            error,
          ])
        : 0;
    },
  );
}

function installDirectoryLookup(
  files: HostFiles,
  fileURL: (path: string, directory: boolean) => Promise<number>,
  fail: Fail,
): void {
  const { host } = files;
  host.method(
    MANAGER,
    false,
    "URLForDirectory:inDomain:appropriateForURL:create:error:",
    async (self, args) => {
      const error = args(Argument.Fifth);
      const path = SEARCH_DIRECTORIES.get(args(Argument.First));
      if (!path || !(args(Argument.Second) & USER_DOMAIN))
        return fail(error, CocoaError.NoSuchFile);
      if (args(Argument.Fourth)) {
        const created = await host.send(
          self,
          "createDirectoryAtPath:withIntermediateDirectories:attributes:error:",
          [host.string(path), 1, IGNORED_ATTRIBUTE_ARGUMENT, error],
        );
        if (!created) return 0;
      }
      return fileURL(path, true);
    },
  );
}
