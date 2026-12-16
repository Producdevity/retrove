import { installUrlPaths, pathComponents } from "../paths";
import type { FoundationContext } from "./types";

const URL_CLASS = "NSURL";
const SCHEME_SUFFIX = 1;
const PREFIX = 1;
type Component = [string, (url: URL) => string, (value: string) => string];

/** A URL's path as iOS reports it: decoded, without the slash that marks a directory. */
function filePath(url: URL): string {
  return decodeURIComponent(url.pathname).replace(/(?<=.)\/$/, "");
}
async function isDirectory({ heap, cpu, send, h }: FoundationContext, path: number) {
  const result = heap.zero(1);
  try {
    const manager = Number(await send(h.classPointer("NSFileManager"), "defaultManager"));
    await send(manager, "fileExistsAtPath:isDirectory:", [path, result]);
    return cpu.read(result, 1)[0] === 1;
  } finally {
    heap.free(result);
  }
}
export function installUrls(ctx: FoundationContext): void {
  const { method, hostClass, h, state, string, text, retain, destroy } = ctx;
  hostClass(URL_CLASS, "NSObject");
  installUrlPaths({ method, string, urls: state.urls });
  const urlOf = (self: number): URL => {
    const found = state.urls.get(self);
    if (!found) throw new Error("Unknown NSURL");
    return found;
  };
  const create = (cls: number, value: string, base?: URL): number =>
    URL.canParse(value, base) ? h.url(new URL(value, base), cls) : 0;
  method(URL_CLASS, true, "URLWithString:", (cls, args) => create(cls, text(args(0))));
  method(URL_CLASS, true, "URLWithString:relativeToURL:", (cls, args) =>
    create(cls, text(args(0)), state.urls.get(args(1))),
  );
  method(URL_CLASS, false, "initWithString:", (self, args) => {
    const value = text(args(0));
    if (URL.canParse(value)) {
      state.urls.set(self, new URL(value));
      return self;
    }
    destroy(self);
    return 0;
  });
  method(URL_CLASS, false, "isFileURL", (self) =>
    Number(state.urls.get(self)?.protocol === "file:"),
  );
  const components: Component[] = [
    ["host", (url) => url.hostname, (value) => value],
    ["scheme", (url) => url.protocol, (value) => value.slice(0, -SCHEME_SUFFIX)],
    ["query", (url) => url.search, (value) => value.slice(PREFIX)],
    ["fragment", (url) => url.hash, (value) => value.slice(PREFIX)],
    ["user", (url) => url.username, (value) => value],
    ["password", (url) => url.password, (value) => value],
  ];
  for (const [name, pick, strip] of components) {
    method(URL_CLASS, false, name, (self) => {
      const value = pick(urlOf(self));
      return value ? string(strip(value)) : 0;
    });
  }
  method(URL_CLASS, false, "port", (self) =>
    urlOf(self).port ? h.number(Number(urlOf(self).port)) : 0,
  );
  method(URL_CLASS, false, "absoluteString", (self) => string(urlOf(self).href));
  // URLs are stored resolved, so every NSURL is its own absolute URL with no base.
  method(URL_CLASS, false, "absoluteURL", (self) => self);
  method(URL_CLASS, false, "baseURL", () => 0);
  method(URL_CLASS, false, "relativeString", (self) => string(urlOf(self).href));
  method(URL_CLASS, false, "resourceSpecifier", (self) => {
    const { href, protocol } = urlOf(self);
    return string(href.slice(protocol.length));
  });
  method(URL_CLASS, false, "copy", retain);
  method(URL_CLASS, false, "copyWithZone:", retain);
  method(URL_CLASS, false, "dealloc", (self) => {
    state.urls.delete(self);
    destroy(self);
  });
  installFileUrls(ctx, urlOf);
  installBundleUrls(ctx);
}

function installFileUrls(ctx: FoundationContext, urlOf: (self: number) => URL): void {
  const { method, h, string, text, utf8 } = ctx;
  method(URL_CLASS, true, "fileURLWithPath:", async (cls, args) => {
    const path = text(args(0));
    const suffix = !path.endsWith("/") && (await isDirectory(ctx, args(0))) ? "/" : "";
    return h.url(h.fileURL(path + suffix), cls);
  });
  method(URL_CLASS, true, "fileURLWithPath:isDirectory:", (cls, args) =>
    h.url(h.fileURL(text(args(0)) + (args(1) ? "/" : "")), cls),
  );
  method(URL_CLASS, false, "pathComponents", (self) => {
    const parts = pathComponents(filePath(urlOf(self))).map(string);
    return ctx.autorelease(ctx.array(parts));
  });
  for (const selector of ["path", "relativePath"])
    method(URL_CLASS, false, selector, (self) => string(filePath(urlOf(self))));
  method(URL_CLASS, false, "fileSystemRepresentation", (self) =>
    utf8(string(filePath(urlOf(self)))),
  );
  method(URL_CLASS, false, "URLByAppendingPathComponent:", (self, args) => {
    const result = new URL(urlOf(self));
    const component = text(args(0)).replace(/^\/+/, "");
    result.pathname = `${result.pathname.replace(/\/$/, "")}/${component}`;
    return h.url(result);
  });
}
function installBundleUrls(ctx: FoundationContext): void {
  const { method, h, ipa, text, send } = ctx;
  method("NSBundle", false, "isLoaded", () => 1);
  method("NSBundle", false, "bundleURL", () => h.url(h.fileURL(`/${ipa.bundlePath}/`)));
  method("NSBundle", false, "resourceURL", () => h.url(h.fileURL(`/${ipa.bundlePath}/`)));
  method("NSBundle", false, "URLForResource:withExtension:", async (self, args) => {
    const path = await send(self, "pathForResource:ofType:", [args(0), args(1)]);
    return typeof path === "number" && path ? h.url(h.fileURL(text(path))) : 0;
  });
}
