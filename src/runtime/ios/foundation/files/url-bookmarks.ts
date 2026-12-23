import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";

const URL_CLASS = "NSURL";
const MAGIC = "retrove-bookmark:1:";
const CocoaError = {
  ReadNoSuchFile: 260,
  ReadCorruptFile: 259,
  ReadUnsupportedScheme: 262,
} as const;
const POSIX_NO_ENTRY = 2;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** The bookmark is the absolute file URL; resolving it never finds the item moved, so it is never stale. */
const bookmarkBytes = (href: string): Uint8Array => encoder.encode(MAGIC + href);

/** Bookmark data for file URLs, encoded as the absolute URL and resolved against the guest file system. */
export function installUrlBookmarks(files: HostFiles): void {
  const { host } = files;
  const fail = (output: number, code: number): number => {
    if (output) host.write(output, files.makeError(code, ErrorDomain.Cocoa));
    return 0;
  };
  const hrefOf = (data: number): string | undefined => {
    if (!data || !host.isKind(data, "NSData")) return undefined;
    const bytes = host.plist(data);
    if (!(bytes instanceof Uint8Array)) return undefined;
    const text = decoder.decode(bytes);
    return text.startsWith(MAGIC) ? text.slice(MAGIC.length) : undefined;
  };
  const exists = async (url: number): Promise<boolean | number> => {
    if (!(await host.send(url, "isFileURL"))) return CocoaError.ReadUnsupportedScheme;
    const status = await files.status(host.text(await files.sendNumber(url, "path")));
    if (typeof status !== "number") return true;
    return status === POSIX_NO_ENTRY ? CocoaError.ReadNoSuchFile : status;
  };
  const create = async (url: number, output: number): Promise<number> => {
    const found = await exists(url);
    if (found !== true) return fail(output, Number(found));
    const href = host.text(await files.sendNumber(url, "absoluteString"));
    return host.property(bookmarkBytes(href));
  };
  const resolve = async (data: number, stale: number, output: number): Promise<number> => {
    const href = hrefOf(data);
    if (href === undefined) return fail(output, CocoaError.ReadCorruptFile);
    const url = await files.sendNumber(files.className(URL_CLASS), "URLWithString:", [
      host.string(href),
    ]);
    const found = url ? await exists(url) : CocoaError.ReadCorruptFile;
    if (found !== true) return fail(output, Number(found));
    if (stale) host.cpu.write(stale, Uint8Array.of(0));
    return url;
  };
  host.method(
    URL_CLASS,
    false,
    "bookmarkDataWithOptions:includingResourceValuesForKeys:relativeToURL:error:",
    (self, args) => create(self, args(Argument.Fourth)),
  );
  host.method(
    URL_CLASS,
    true,
    "URLByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:",
    (_, args) => resolve(args(Argument.First), args(Argument.Fourth), args(Argument.Fifth)),
  );
  host.method(
    URL_CLASS,
    false,
    "initByResolvingBookmarkData:options:relativeToURL:bookmarkDataIsStale:error:",
    async (self, args) => {
      const url = await resolve(args(Argument.First), args(Argument.Fourth), args(Argument.Fifth));
      if (url)
        await files.sendNumber(self, "initWithString:", [
          await files.sendNumber(url, "absoluteString"),
        ]);
      else host.destroy(self);
      return url ? self : 0;
    },
  );
  host.method(URL_CLASS, true, "resourceValuesForKeys:fromBookmarkData:", async (_, args) => {
    const url = await resolve(args(Argument.Second), 0, 0);
    return url
      ? files.sendNumber(url, "resourceValuesForKeys:error:", [args(Argument.First), 0])
      : 0;
  });
  installBookmarkFiles(files, hrefOf, fail);
}

function installBookmarkFiles(
  files: HostFiles,
  hrefOf: (data: number) => string | undefined,
  fail: (output: number, code: number) => number,
): void {
  const { host } = files;
  host.method(URL_CLASS, true, "writeBookmarkData:toURL:options:error:", async (_, args) => {
    if (hrefOf(args(Argument.First)) === undefined)
      return fail(args(Argument.Fourth), CocoaError.ReadCorruptFile);
    const written = await files.sendNumber(args(Argument.First), "writeToURL:options:error:", [
      args(Argument.Second),
      0,
      args(Argument.Fourth),
    ]);
    return written;
  });
  host.method(URL_CLASS, true, "bookmarkDataWithContentsOfURL:error:", async (_, args) => {
    const data = await files.sendNumber(files.className("NSData"), "dataWithContentsOfURL:", [
      args(Argument.First),
    ]);
    if (hrefOf(data) === undefined) return fail(args(Argument.Second), CocoaError.ReadCorruptFile);
    return data;
  });
}
