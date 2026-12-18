import { allocatorDenied } from "./allocator";
import { bridge, type Bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const URL_CLASS = "NSURL";
const NO_PORT = -1;

function creators(host: CoreFoundationHost, tools: Bridge): Record<string, CoreFoundationFunction> {
  const url = tools.cls(URL_CLASS);
  /** Create functions take an allocator first and yield nothing from kCFAllocatorNull. */
  const create =
    (build: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      allocatorDenied(host, a(0)) ? 0 : build(a);
  return {
    _CFURLCreateWithString: create((a) =>
      a(Argument.Second)
        ? tools.copy(url, "URLWithString:relativeToURL:", [a(Argument.Second), a(Argument.Third)])
        : 0,
    ),
    _CFURLCreateCopyAppendingPathComponent: create((a) =>
      tools.copy(a(Argument.Second), "URLByAppendingPathComponent:isDirectory:", [
        a(Argument.Third),
        a(Argument.Fourth),
      ]),
    ),
    _CFURLCreateCopyDeletingLastPathComponent: create((a) =>
      tools.copy(a(Argument.Second), "URLByDeletingLastPathComponent"),
    ),
    _CFURLCreateCopyAppendingPathExtension: create((a) =>
      tools.copy(a(Argument.Second), "URLByAppendingPathExtension:", [a(Argument.Third)]),
    ),
    _CFURLCreateCopyDeletingPathExtension: create((a) =>
      tools.copy(a(Argument.Second), "URLByDeletingPathExtension"),
    ),
  };
}

/** The path of a URL as text from which NSString derives the last component and extension. */
function pathQueries(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const fromPath =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      const path = tools.pointer(await host.send(a(0), "path"));
      return path ? tools.copy(path, selector) : 0;
    };
  return {
    _CFURLCopyLastPathComponent: fromPath("lastPathComponent"),
    _CFURLCopyPathExtension: fromPath("pathExtension"),
    _CFURLHasDirectoryPath: async (a) => {
      const text = tools.pointer(await host.send(a(0), "relativeString"));
      const path = text ? host.text(text).split(/[?#]/u)[0] : "";
      return Number(Boolean(path?.endsWith("/")));
    },
  };
}

function components(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const copy =
    (selector: string): CoreFoundationFunction =>
    (a) =>
      tools.copy(a(0), selector);
  return {
    _CFURLGetString: (a) => host.send(a(0), "relativeString"),
    _CFURLGetBaseURL: (a) => host.send(a(0), "baseURL"),
    _CFURLCopyAbsoluteURL: copy("absoluteURL"),
    _CFURLCopyScheme: copy("scheme"),
    _CFURLCopyHostName: copy("host"),
    _CFURLCopyPath: copy("path"),
    _CFURLCopyFileSystemPath: copy("path"),
    _CFURLCopyFragment: copy("fragment"),
    _CFURLCopyResourceSpecifier: copy("resourceSpecifier"),
    _CFURLCopyUserName: copy("user"),
    _CFURLCopyPassword: copy("password"),
    _CFURLCanBeDecomposed: () => 1,
    _CFURLGetPortNumber: async (a) => {
      const port = tools.pointer(await host.send(a(0), "port"));
      const value = port ? await host.send(port, "intValue") : NO_PORT;
      return typeof value === "number" ? value : NO_PORT;
    },
    _CFURLGetFileSystemRepresentation: (a) =>
      host.send(a(0), "getFileSystemRepresentation:maxLength:", [
        a(Argument.Third),
        a(Argument.Fourth),
      ]),
  };
}

export function urlFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  return { ...creators(host, tools), ...pathQueries(host, tools), ...components(host, tools) };
}
