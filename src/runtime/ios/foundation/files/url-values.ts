import { Argument } from "../../objc/host";
import { fileAttributes } from "../file-attribute-reader";
import { ErrorField } from "../errors";
import { ErrorDomain } from "../host/constants";
import { stringLastPathComponent } from "../paths";
import type { HostFiles } from "./host-files";
import { itemValues } from "./url-item-values";
import { TemporaryValues } from "./url-temporary-values";

const URL_CLASS = "NSURL";
const Key = {
  Name: "NSURLNameKey",
  LocalizedName: "NSURLLocalizedNameKey",
  IsDirectory: "NSURLIsDirectoryKey",
  IsRegularFile: "NSURLIsRegularFileKey",
  IsSymbolicLink: "NSURLIsSymbolicLinkKey",
  IsHidden: "NSURLIsHiddenKey",
  FileSize: "NSURLFileSizeKey",
  Modified: "NSURLContentModificationDateKey",
  Created: "NSURLCreationDateKey",
  Excluded: "NSURLIsExcludedFromBackupKey",
  Ubiquitous: "NSURLIsUbiquitousItemKey",
} as const;
/** The strings behind the keys; apps import them as exported constants. */
export const UrlResourceKeys: readonly string[] = Object.values(Key);
const CocoaError = {
  NoSuchFile: 4,
  ReadNoSuchFile: 260,
  ReadUnsupportedScheme: 262,
  InvalidFilename: 514,
  UnsupportedFeature: 3328,
} as const;
const POSIX_NO_ENTRY = 2;
const DIRECTORY_TYPE = "NSFileTypeDirectory";
const REGULAR_TYPE = "NSFileTypeRegular";
/** The error detail that lists the values a failed change left alone. */
const UNSET_KEYS = "NSURLKeysOfUnsetValuesKey";
type Values = Map<string, unknown>;

/** Resource values of file URLs, computed from the guest file system. */
export function installUrlValues(files: HostFiles): void {
  const { host } = files;
  const { method } = host;
  const exclusions = new Map<string, boolean>();
  const pathOf = async (url: number): Promise<string | undefined> =>
    (await host.send(url, "isFileURL"))
      ? host.text(await files.sendNumber(url, "path"))
      : undefined;
  const temporary = new TemporaryValues(host);
  const fail = (output: number, code: number, domain: string): number => {
    if (output) host.write(output, files.makeError(code, domain));
    return 0;
  };
  const values = async (path: string): Promise<Values | number> => {
    const stat = await files.status(path);
    if (typeof stat === "number") return stat;
    const attributes = fileAttributes(stat);
    const type = attributes["NSFileType"];
    const name = stringLastPathComponent(path);
    const known: Values = new Map<string, unknown>([
      ...(await itemValues(files, path, stat)),
      [Key.Name, name],
      [Key.LocalizedName, name],
      [Key.IsDirectory, type === DIRECTORY_TYPE],
      [Key.IsRegularFile, type === REGULAR_TYPE],
      [Key.IsSymbolicLink, false],
      [Key.IsHidden, name.startsWith(".")],
      [Key.Modified, attributes["NSFileModificationDate"]],
      [Key.Created, attributes["NSFileCreationDate"]],
      [Key.Excluded, exclusions.get(path) ?? false],
      [Key.Ubiquitous, false],
    ]);
    if (type !== DIRECTORY_TYPE) known.set(Key.FileSize, attributes["NSFileSize"]);
    return known;
  };
  /** The values for a URL, or undefined after writing why it has none. */
  const lookup = async (url: number, output: number): Promise<Values | undefined> => {
    const path = await pathOf(url);
    if (path === undefined) {
      fail(output, CocoaError.ReadUnsupportedScheme, ErrorDomain.Cocoa);
      return undefined;
    }
    const found = await values(path);
    if (typeof found !== "number") return found;
    if (found === POSIX_NO_ENTRY) fail(output, CocoaError.ReadNoSuchFile, ErrorDomain.Cocoa);
    else fail(output, found, ErrorDomain.POSIX);
    return undefined;
  };
  method(URL_CLASS, false, "getResourceValue:forKey:error:", async (self, args) => {
    const key = host.text(args(Argument.Second));
    const found = await lookup(self, args(Argument.Third));
    if (!found) return 0;
    const path = await pathOf(self);
    const stored = path === undefined ? undefined : temporary.get(path, key);
    host.write(
      args(Argument.First),
      stored ?? (found.has(key) ? host.property(found.get(key)) : 0),
    );
    return 1;
  });
  method(URL_CLASS, false, "setTemporaryResourceValue:forKey:", async (self, args) => {
    const path = await pathOf(self);
    if (path !== undefined)
      await temporary.set(path, host.text(args(Argument.Second)), args(Argument.First));
  });
  method(URL_CLASS, false, "resourceValuesForKeys:error:", async (self, args) => {
    const found = await lookup(self, args(Argument.Second));
    if (!found) return 0;
    const wanted = host.items(args(Argument.First)).map((key) => host.text(key));
    return host.property(
      Object.fromEntries(
        wanted.filter((key) => found.has(key)).map((key) => [key, found.get(key)]),
      ),
    );
  });
  method(URL_CLASS, false, "checkResourceIsReachableAndReturnError:", async (self, args) =>
    Number(Boolean(await lookup(self, args(Argument.First)))),
  );
  installUrlSetters(files, exclusions, fail);
}

type Failure = (output: number, code: number, domain: string) => number;

/** Only the backup exclusion of an existing file is settable; Apple's backup service never sees guest files. */
function installUrlSetters(
  files: HostFiles,
  exclusions: Map<string, boolean>,
  fail: Failure,
): void {
  const { host } = files;
  const set = async (url: number, key: string, value: number, output: number) => {
    if (!(await host.send(url, "isFileURL")))
      return fail(output, CocoaError.InvalidFilename, ErrorDomain.Cocoa);
    const path = host.text(await files.sendNumber(url, "path"));
    const status = await files.status(path);
    if (typeof status === "number")
      return status === POSIX_NO_ENTRY
        ? fail(output, CocoaError.NoSuchFile, ErrorDomain.Cocoa)
        : fail(output, status, ErrorDomain.POSIX);
    if (key !== Key.Excluded || !value || !host.isKind(value, "NSNumber"))
      return fail(output, CocoaError.UnsupportedFeature, ErrorDomain.Cocoa);
    exclusions.set(path, Boolean(await host.send(value, "boolValue")));
    return 1;
  };
  host.method(URL_CLASS, false, "setResourceValue:forKey:error:", (self, args) =>
    set(self, host.text(args(Argument.Second)), args(Argument.First), args(Argument.Third)),
  );
  host.method(URL_CLASS, false, "setResourceValues:error:", async (self, args) => {
    const pending = host.entries(args(Argument.First)).map(([key, value]) => ({ key, value }));
    for (const [index, { key, value }] of pending.entries())
      if (!(await set(self, host.text(key), value, args(Argument.Second)))) {
        const unset = pending.slice(index).map((entry) => host.text(entry.key));
        if (args(Argument.Second))
          host.write(
            host.read(args(Argument.Second)) + ErrorField.UserInfo,
            host.retain(host.property({ [UNSET_KEYS]: unset })),
          );
        return 0;
      }
    return 1;
  });
  for (const selector of ["removeAllCachedResourceValues", "removeCachedResourceValueForKey:"])
    host.method(URL_CLASS, false, selector, () => undefined);
}
