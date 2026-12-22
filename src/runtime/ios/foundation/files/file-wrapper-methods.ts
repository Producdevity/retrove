import { Argument, type HostMethod } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import { ExceptionName, GuestRaise } from "../exceptions";
import { ErrorDomain } from "../host/constants";
import { FileWrapperStorage, lastName, WrapperError } from "./file-wrapper-storage";
import { FileWrappers, WRAPPER, WrapperKind } from "./file-wrappers";
import type { HostFiles } from "./host-files";

const WRITING_WITH_NAME_UPDATING = 2;

function kindMethods(wrappers: FileWrappers) {
  const { host } = wrappers.files;
  /** A method only one kind of wrapper has. */
  return (kind: WrapperKind, selector: string, body: HostMethod): void =>
    host.method(WRAPPER, false, selector, (self, args) => {
      if (wrappers.get(self).kind !== kind)
        throw new GuestRaise(
          ExceptionName.InternalInconsistency,
          `-[NSFileWrapper ${selector}] is only for ${kind} file wrappers.`,
        );
      return body(self, args);
    });
}
function preferredName(wrappers: FileWrappers, child: number): string {
  const { preferred } = wrappers.get(child);
  if (!preferred)
    throw new GuestRaise(ExceptionName.InvalidArgument, "The file wrapper has no preferred name.");
  return preferred;
}

function installDirectories(wrappers: FileWrappers): void {
  const { files } = wrappers,
    { host } = files,
    method = kindMethods(wrappers);
  const directory = (selector: string, body: HostMethod) =>
    method(WrapperKind.Directory, selector, body);
  host.method(WRAPPER, false, "initDirectoryWithFileWrappers:", async (self, args) => {
    wrappers.create(self, WrapperKind.Directory);
    for (const [key, child] of args(Argument.First) ? host.entries(args(Argument.First)) : []) {
      if (!wrappers.get(child).preferred) await host.send(child, "setPreferredFilename:", [key]);
      wrappers.put(self, host.text(key), child);
    }
    return self;
  });
  directory("addFileWrapper:", (self, args) => {
    const child = args(Argument.First);
    return host.string(wrappers.add(self, child, preferredName(wrappers, child)));
  });
  directory("addRegularFileWithContents:preferredFilename:", async (self, args) => {
    const child = pointerResult(
      await host.send(host.alloc(files.className(WRAPPER)), "initRegularFileWithContents:", [
        args(Argument.First),
      ]),
    );
    try {
      await host.send(child, "setPreferredFilename:", [args(Argument.Second)]);
      return await host.send(self, "addFileWrapper:", [child]);
    } finally {
      await host.release(child);
    }
  });
  directory("removeFileWrapper:", async (self, args) => {
    const name = wrappers.nameOf(self, args(Argument.First));
    if (name !== undefined) await wrappers.remove(self, name);
  });
  directory("fileWrappers", async (self) => {
    const result = pointerResult(
      await host.send(files.className("NSMutableDictionary"), "dictionary"),
    );
    for (const [name, child] of wrappers.get(self).children)
      await host.send(result, "setObject:forKey:", [child, host.string(name)]);
    return result;
  });
  directory("keyForFileWrapper:", (self, args) => {
    const name = wrappers.nameOf(self, args(Argument.First));
    return name === undefined ? 0 : host.string(name);
  });
}

function installProperties(wrappers: FileWrappers): void {
  const { host } = wrappers.files;
  const method = (selector: string, body: HostMethod) =>
    host.method(WRAPPER, false, selector, body);
  for (const [selector, kind] of [
    ["isDirectory", WrapperKind.Directory],
    ["isRegularFile", WrapperKind.Regular],
    ["isSymbolicLink", WrapperKind.Link],
  ] as const)
    method(selector, (self) => Number(wrappers.get(self).kind === kind));
  const only = kindMethods(wrappers);
  only(WrapperKind.Regular, "regularFileContents", (self) => wrappers.get(self).contents);
  only(WrapperKind.Link, "symbolicLinkDestinationURL", (self) => wrappers.get(self).contents);
  const named = (pointer: number): string => {
    const name = pointer ? host.text(pointer) : "";
    if (!name) throw new GuestRaise(ExceptionName.InvalidArgument, "A file wrapper needs a name.");
    return name;
  };
  const stringOrNil = (value: string | undefined) => (value === undefined ? 0 : host.string(value));
  method("filename", (self) => stringOrNil(wrappers.get(self).filename));
  method("preferredFilename", (self) => stringOrNil(wrappers.get(self).preferred));
  method("setFilename:", (self, args) => {
    wrappers.get(self).filename = named(args(Argument.First));
  });
  method("setPreferredFilename:", async (self, args) => {
    const wrapper = wrappers.get(self),
      name = named(args(Argument.First));
    if (name === wrapper.preferred) return;
    host.retain(self);
    try {
      const parents = [...wrapper.parents];
      for (const parent of parents) await host.send(parent, "removeFileWrapper:", [self]);
      wrapper.preferred = name;
      for (const parent of parents) await host.send(parent, "addFileWrapper:", [self]);
    } finally {
      await host.release(self);
    }
  });
  method("fileAttributes", (self) => wrappers.attributes(self));
  method("setFileAttributes:", async (self, args) => {
    const wrapper = wrappers.get(self),
      previous = wrapper.attributes;
    wrapper.attributes = await wrappers.hold(args(Argument.First));
    if (previous) await host.release(previous);
  });
}

function installStorage(wrappers: FileWrappers): void {
  const { files } = wrappers,
    { host } = files,
    storage = new FileWrapperStorage(wrappers);
  const fail = (error: number, code: number): number => {
    if (error) host.write(error, files.makeError(code, ErrorDomain.Cocoa));
    return 0;
  };
  const method = (selector: string, body: HostMethod) =>
    host.method(WRAPPER, false, selector, body);
  method("initWithURL:options:error:", async (self, args) => {
    const path = await storage.path(args(Argument.First));
    const wrapper = wrappers.create(self, WrapperKind.Regular);
    const failure =
      path === undefined ? WrapperError.ReadUnsupportedScheme : await storage.read(self, path);
    if (failure || path === undefined) {
      await host.release(self);
      return fail(args(Argument.Third), failure ?? WrapperError.ReadUnknown);
    }
    wrapper.preferred = wrapper.filename = lastName(path);
    return self;
  });
  method("readFromURL:options:error:", async (self, args) => {
    const path = await storage.path(args(Argument.First));
    const failure =
      path === undefined ? WrapperError.ReadUnsupportedScheme : await storage.read(self, path);
    return failure ? fail(args(Argument.Third), failure) : 1;
  });
  method("writeToURL:options:originalContentsURL:error:", async (self, args) => {
    const path = await storage.path(args(Argument.First));
    const failure = path ? await storage.write(self, path) : WrapperError.WriteUnsupportedScheme;
    if (failure) return fail(args(Argument.Fourth), failure);
    if (args(Argument.Second) & WRITING_WITH_NAME_UPDATING) await storage.updateNames(self);
    return 1;
  });
  method("matchesContentsOfURL:", async (self, args) => {
    const path = await storage.path(args(Argument.First));
    return Number(path !== undefined && (await storage.matches(self, path)));
  });
}

/** NSFileWrapper: files and file packages held in memory. */
export function installFileWrappers(files: HostFiles): void {
  const { host } = files,
    wrappers = new FileWrappers(files);
  host.hostClass(WRAPPER, "NSObject");
  for (const [selector, kind] of [
    ["initRegularFileWithContents:", WrapperKind.Regular],
    ["initSymbolicLinkWithDestinationURL:", WrapperKind.Link],
  ] as const)
    host.method(WRAPPER, false, selector, async (self, args) => {
      wrappers.create(self, kind, await wrappers.hold(args(Argument.First)));
      return self;
    });
  host.method(WRAPPER, false, "dealloc", async (self) => {
    await wrappers.dispose(self);
    host.destroy(self);
  });
  installDirectories(wrappers);
  installProperties(wrappers);
  installStorage(wrappers);
}
