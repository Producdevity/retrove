import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";

const MANAGER = "NSFileManager";
const Access = { Execute: 1, Write: 2, Read: 4 } as const;
const POSIX = { Unsupported: 45 } as const;
const PARENT_SEPARATOR = "/";
const DESCENDANT_SEPARATOR = "/";

async function drain(files: HostFiles, enumerator: number): Promise<number[]> {
  const names: number[] = [];
  for (let next = await files.sendNumber(enumerator, "nextObject"); next;) {
    names.push(next);
    next = await files.sendNumber(enumerator, "nextObject");
  }
  return names;
}

function parentOf(path: string): string {
  const trimmed = path.replace(/\/+$/u, "");
  const slash = trimmed.lastIndexOf(PARENT_SEPARATOR);
  if (slash < 0) return ".";
  return slash === 0 ? PARENT_SEPARATOR : trimmed.slice(0, slash);
}

/** Path-based NSFileManager queries beyond the basic set. */
export function installManagerExtras(files: HostFiles): void {
  const { host } = files;
  const { method } = host;
  const access = (mode: number) => async (_: number, args: (index: number) => number) => {
    const path = args(Argument.First);
    return Number(
      Boolean(path) &&
        (await files.pathCall(host.text(path), (pointer) =>
          files.invoke("_access", pointer, mode),
        )) === 0,
    );
  };
  method(MANAGER, false, "isReadableFileAtPath:", access(Access.Read));
  method(MANAGER, false, "isWritableFileAtPath:", access(Access.Write));
  method(MANAGER, false, "isExecutableFileAtPath:", access(Access.Execute));
  method(MANAGER, false, "isDeletableFileAtPath:", async (_, args) => {
    const path = args(Argument.First);
    if (!path) return 0;
    const text = host.text(path);
    const exists = await files.pathCall(text, (pointer) => files.stat(pointer, 0));
    if (!exists) return 0;
    return Number(
      (await files.pathCall(parentOf(text), (pointer) =>
        files.invoke("_access", pointer, Access.Write),
      )) === 0,
    );
  });
  method(MANAGER, false, "fileSystemRepresentationWithPath:", (_, args) =>
    host.utf8(args(Argument.First)),
  );
  method(MANAGER, false, "directoryContentsAtPath:", async (self, args) =>
    host.send(self, "contentsOfDirectoryAtPath:error:", [args(Argument.First), 0]),
  );
  method(MANAGER, false, "fileSystemAttributesAtPath:", (self, args) =>
    host.send(self, "attributesOfFileSystemForPath:error:", [args(Argument.First), 0]),
  );
  method(MANAGER, false, "componentsToDisplayForPath:", (_, args) =>
    host.send(args(Argument.First), "pathComponents"),
  );
  method(MANAGER, false, "subpathsAtPath:", async (self, args) => {
    const enumerator = await files.sendNumber(self, "enumeratorAtPath:", [args(Argument.First)]);
    return enumerator ? host.autorelease(host.array(await drain(files, enumerator))) : 0;
  });
  method(MANAGER, false, "subpathsOfDirectoryAtPath:error:", async (self, args) => {
    const enumerator = await files.sendNumber(self, "enumeratorAtPath:", [args(Argument.First)]);
    return enumerator
      ? host.autorelease(host.array(await drain(files, enumerator)))
      : files.failure(args(Argument.Second));
  });
  installComparison(files);
  installLinks(files);
  installDelegate(files);
}

/** Directory contents compare by names and bytes; the guest has no other file kinds. */
async function sameContents(files: HostFiles, first: string, second: string): Promise<boolean> {
  const { host } = files;
  const modes = await Promise.all(
    [first, second].map((path) => files.pathCall(path, (pointer) => files.stat(pointer, 0))),
  );
  const [one, two] = modes;
  if (!one || !two) return false;
  if (files.isDirectory(one) !== files.isDirectory(two)) return false;
  if (!files.isDirectory(one)) {
    const [left, right] = await Promise.all(
      [first, second].map((path) => files.contents(host.string(path))),
    );
    return Boolean(
      left && right && left.length === right.length && left.every((v, i) => v === right[i]),
    );
  }
  const names = await Promise.all(
    [first, second].map((path) => files.pathCall(path, (pointer) => files.listNames(pointer))),
  );
  const [left, right] = names;
  if (!left || !right || left.length !== right.length) return false;
  const known = new Set(right);
  for (const name of left) {
    if (!known.has(name)) return false;
    if (
      !(await sameContents(
        files,
        first + DESCENDANT_SEPARATOR + name,
        second + DESCENDANT_SEPARATOR + name,
      ))
    )
      return false;
  }
  return true;
}

function installComparison(files: HostFiles): void {
  const { host } = files;
  host.method(MANAGER, false, "contentsEqualAtPath:andPath:", async (_, args) => {
    const [first, second] = [args(Argument.First), args(Argument.Second)];
    if (!first || !second) return 0;
    return Number(await sameContents(files, host.text(first), host.text(second)));
  });
}

/** The guest filesystem has no links, so link creation reports the platform's own refusal. */
function installLinks(files: HostFiles): void {
  const { host } = files;
  const refuse = (output: number): number => {
    if (output) host.write(output, files.makeError(POSIX.Unsupported, ErrorDomain.POSIX));
    return 0;
  };
  host.method(MANAGER, false, "linkItemAtPath:toPath:error:", (_, args) =>
    refuse(args(Argument.Third)),
  );
  host.method(MANAGER, false, "createSymbolicLinkAtPath:pathContent:", () => 0);
  host.method(MANAGER, false, "pathContentOfSymbolicLinkAtPath:", () => 0);
  host.method(MANAGER, false, "linkItemAtURL:toURL:error:", (_, args) =>
    refuse(args(Argument.Third)),
  );
  host.method(MANAGER, false, "createSymbolicLinkAtURL:withDestinationURL:error:", (_, args) =>
    refuse(args(Argument.Third)),
  );
}

function installDelegate(files: HostFiles): void {
  const { host } = files;
  const delegates = new Map<number, number>();
  host.method(MANAGER, false, "delegate", (self) => delegates.get(self) ?? 0);
  host.method(MANAGER, false, "setDelegate:", (self, args) => {
    delegates.set(self, args(Argument.First));
  });
}
