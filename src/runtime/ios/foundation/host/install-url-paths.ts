import { readString } from "../../../memory/guest-memory";
import { Argument, type GuestArguments } from "../../objc/host";
import { pathWithComponents } from "../paths";
import { UrlComponent, urlPart } from "../url-parts";
import type { FoundationContext } from "./types";

const URL_CLASS = "NSURL";
const EXTENSION_SEPARATOR = ".";
const TRAILING_SLASH = /\/$/u;
const PARENT_ENTRY = "../";

/** Whether the guest file system holds a directory at the NSString path. */
export async function isDirectory({ heap, cpu, send, h }: FoundationContext, path: number) {
  const result = heap.zero(1);
  try {
    const manager = Number(await send(h.classPointer("NSFileManager"), "defaultManager"));
    await send(manager, "fileExistsAtPath:isDirectory:", [path, result]);
    return cpu.read(result, 1)[0] === 1;
  } finally {
    heap.free(result);
  }
}
function withoutSlash(path: string): string {
  return path.length > 1 ? path.replace(TRAILING_SLASH, "") : path;
}
function replacePath(url: URL, path: string): URL {
  const result = new URL(url);
  result.pathname = path;
  return result;
}
function lastComponentStart(path: string): number {
  return withoutSlash(path).lastIndexOf("/");
}
function deletingExtension(path: string): string {
  const trimmed = withoutSlash(path);
  const dot = trimmed.lastIndexOf(EXTENSION_SEPARATOR);
  return dot > trimmed.lastIndexOf("/") + 1 ? trimmed.slice(0, dot) : trimmed;
}

/** Path editing on NSURLs, which the guest keeps as resolved WHATWG URLs. */
export function installFileUrlPaths(ctx: FoundationContext, urlOf: (self: number) => URL): void {
  const { method, h, text } = ctx;
  const make = (url: URL) => h.url(url);
  method(URL_CLASS, false, "URLByAppendingPathComponent:isDirectory:", (self, args) => {
    const url = urlOf(self);
    const component = text(args(Argument.First)).replace(/^\/+/u, "");
    return make(
      replacePath(
        url,
        `${withoutSlash(url.pathname)}/${component}${args(Argument.Second) ? "/" : ""}`,
      ),
    );
  });
  method(URL_CLASS, false, "URLByAppendingPathExtension:", (self, args) => {
    const url = urlOf(self);
    const extension = text(args(Argument.First));
    return make(replacePath(url, `${withoutSlash(url.pathname)}.${extension}`));
  });
  method(URL_CLASS, false, "URLByDeletingLastPathComponent", (self) => {
    const url = urlOf(self);
    const start = lastComponentStart(url.pathname);
    const path = url.pathname === "/" ? PARENT_ENTRY : `${url.pathname.slice(0, start)}/`;
    return make(replacePath(url, path));
  });
  method(URL_CLASS, false, "URLByDeletingPathExtension", (self) => {
    const url = urlOf(self);
    return make(replacePath(url, deletingExtension(url.pathname)));
  });
  for (const selector of [
    "standardizedURL",
    "URLByStandardizingPath",
    "URLByResolvingSymlinksInPath",
  ])
    method(URL_CLASS, false, selector, (self) => make(new URL(urlOf(self))));
  method(URL_CLASS, false, "filePathURL", (self) =>
    urlOf(self).protocol === "file:" ? make(new URL(urlOf(self))) : 0,
  );
  method(URL_CLASS, false, "isFileReferenceURL", () => 0);
  method(URL_CLASS, false, "fileReferenceURL", (self) =>
    urlOf(self).protocol === "file:" ? make(new URL(urlOf(self))) : 0,
  );
  method(URL_CLASS, false, "parameterString", (self) => {
    const part = urlPart(urlOf(self).href, UrlComponent.ParameterString);
    return part === undefined ? 0 : ctx.string(part);
  });
  installUrlInitializers(ctx, urlOf);
}

function installUrlInitializers(ctx: FoundationContext, urlOf: (self: number) => URL): void {
  const { method, h, text, state, cpu } = ctx;
  method(URL_CLASS, true, "fileURLWithPathComponents:", (cls, args) =>
    h.url(h.fileURL(pathWithComponents(ctx.items(args(Argument.First)).map(text))), cls),
  );
  method(URL_CLASS, false, "initFileURLWithPath:", async (self, args) => {
    const path = text(args(Argument.First));
    const suffix = !path.endsWith("/") && (await isDirectory(ctx, args(Argument.First))) ? "/" : "";
    state.urls.set(self, h.fileURL(path + suffix));
    return self;
  });
  method(URL_CLASS, false, "initFileURLWithPath:isDirectory:", (self, args) => {
    state.urls.set(
      self,
      h.fileURL(text(args(Argument.First)) + (args(Argument.Second) ? "/" : "")),
    );
    return self;
  });
  const representationURL = (args: GuestArguments): URL => {
    const path = readString(ctx.cpu, args(Argument.First));
    const base = state.urls.get(args(Argument.Third));
    const resolved =
      !base || path.startsWith("/")
        ? path
        : `${decodeURIComponent(withoutSlash(base.pathname))}/${path}`;
    return h.fileURL(resolved + (args(Argument.Second) && !resolved.endsWith("/") ? "/" : ""));
  };
  method(
    URL_CLASS,
    true,
    "fileURLWithFileSystemRepresentation:isDirectory:relativeToURL:",
    (cls, args) => h.url(representationURL(args), cls),
  );
  method(
    URL_CLASS,
    false,
    "initFileURLWithFileSystemRepresentation:isDirectory:relativeToURL:",
    (self, args) => {
      state.urls.set(self, representationURL(args));
      return self;
    },
  );
  method(URL_CLASS, false, "initWithString:relativeToURL:", (self, args) => {
    const value = text(args(Argument.First));
    const base = state.urls.get(args(Argument.Second));
    if (args(Argument.First) && URL.canParse(value, base)) {
      state.urls.set(self, new URL(value, base));
      return self;
    }
    ctx.destroy(self);
    return 0;
  });
  method(URL_CLASS, false, "initWithScheme:host:path:", (self, args) => {
    const [scheme, host, path] = [Argument.First, Argument.Second, Argument.Third].map((index) =>
      args(index) ? text(args(index)) : "",
    );
    const value = `${scheme}://${host}${path}`;
    if (!scheme || !URL.canParse(value)) {
      ctx.destroy(self);
      return 0;
    }
    state.urls.set(self, new URL(value));
    return self;
  });
  method(URL_CLASS, false, "getFileSystemRepresentation:maxLength:", (self, args) => {
    const bytes = new TextEncoder().encode(decodeURIComponent(withoutSlash(urlOf(self).pathname)));
    if (urlOf(self).protocol !== "file:" || bytes.length + 1 > args(Argument.Second)) return 0;
    cpu.write(args(Argument.First), Uint8Array.from([...bytes, 0]));
    return 1;
  });
}
