import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";

const CLASS = "NSFileVersion";
const BOOL_MASK = 0xff;
/** NSFeatureUnsupportedError: the version that is the file itself cannot be deleted. */
const UNSUPPORTED = 3328;

interface Version {
  readonly url: number;
  /** An NSString that tells this state of the file apart from later ones. */
  readonly identifier: number;
  readonly modified: number;
  resolved: boolean;
}

/** NSFileVersion without iCloud: a file has the version on disk and no others. */
export function install({ core, service: host }: FrameworkHost): FrameworkExports {
  const versions = new Map<number, Version>();
  const send = async (target: number, selector: string, args: number[] = []): Promise<number> =>
    target ? Number(await host.send(target, selector, args)) : 0;
  const manager = () => send(host.classNamed("NSFileManager"), "defaultManager");
  const path = (url: number) => send(url, "path");
  const current = async (url: number): Promise<number> => {
    const attributes = await send(await manager(), "attributesOfItemAtPath:error:", [
      await path(url),
      0,
    ]);
    if (!attributes) return 0;
    const modified = await send(attributes, "objectForKey:", [
      host.string("NSFileModificationDate"),
    ]);
    const version = host.alloc(host.classNamed(CLASS));
    versions.set(version, {
      url: await send(url, "copy"),
      identifier: host.retain(await send(modified, "description")),
      modified: host.retain(modified),
      resolved: true,
    });
    return host.autorelease(version);
  };
  host.hostClass(CLASS, "NSObject");
  host.method(CLASS, true, "currentVersionOfItemAtURL:", (_, args) =>
    current(args(Argument.First)),
  );
  host.method(CLASS, true, "versionOfItemAtURL:forPersistentIdentifier:", async (_, args) => {
    const version = await current(args(Argument.First)),
      identifier = versions.get(version)?.identifier ?? 0;
    return (await send(identifier, "isEqual:", [args(Argument.Second)])) ? version : 0;
  });
  for (const selector of ["otherVersionsOfItemAtURL:", "unresolvedConflictVersionsOfItemAtURL:"])
    host.method(CLASS, true, selector, () => host.array([]));
  host.method(CLASS, true, "removeOtherVersionsOfItemAtURL:error:", () => 1);
  host.method(CLASS, false, "URL", (self) => versions.get(self)?.url ?? 0);
  host.method(CLASS, false, "persistentIdentifier", (self) => versions.get(self)?.identifier ?? 0);
  host.method(CLASS, false, "modificationDate", (self) => versions.get(self)?.modified ?? 0);
  host.method(CLASS, false, "isConflict", () => 0);
  host.method(CLASS, false, "localizedName", (self) =>
    send(versions.get(self)?.url ?? 0, "lastPathComponent"),
  );
  host.method(CLASS, false, "localizedNameOfSavingComputer", async () =>
    send(await send(host.classNamed("UIDevice"), "currentDevice"), "name"),
  );
  host.method(CLASS, false, "isResolved", (self) => Number(versions.get(self)?.resolved ?? false));
  host.method(CLASS, false, "setResolved:", (self, args) => {
    const version = versions.get(self);
    if (version) version.resolved = (args(Argument.First) & BOOL_MASK) !== 0;
  });
  host.method(CLASS, false, "removeAndReturnError:", (_, args) => {
    if (args(Argument.First))
      core.memory.write(args(Argument.First), host.error(UNSUPPORTED, ErrorDomain.Cocoa));
    return 0;
  });
  host.method(CLASS, false, "replaceItemAtURL:options:error:", async (self, args) => {
    const target = args(Argument.First),
      files = await manager();
    const data = await send(files, "contentsAtPath:", [await path(versions.get(self)?.url ?? 0)]);
    // NSDataWritingAtomic replaces the file in one step.
    const written = await send(data, "writeToURL:options:error:", [
      target,
      1,
      args(Argument.Third),
    ]);
    return written & BOOL_MASK ? target : 0;
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    const version = versions.get(self);
    versions.delete(self);
    for (const held of [version?.url, version?.identifier, version?.modified])
      if (held) await host.release(held);
    host.destroy(self);
  });
  return {};
}
