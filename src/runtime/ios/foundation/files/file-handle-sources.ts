import { Open } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import { ErrorDomain } from "../host/constants";
import { NULL_DEVICE, type FileHandles } from "./file-handles";
import type { HostFiles } from "./host-files";

const CLASS = "NSFileHandle";
const POSIX_NO_ENTRY = 2;
/** NSFileReadNoSuchFileError, NSFileNoSuchFileError and NSFileReadUnsupportedSchemeError. */
const CocoaError = { ReadNoSuchFile: 260, NoSuchFile: 4, ReadUnsupportedScheme: 262 } as const;
const StandardDescriptor = { Input: 0, Output: 1, Error: 2 } as const;

/** Handles on the standard streams, the null device, descriptors and file URLs. */
export function installHandleSources(files: HostFiles, handles: FileHandles): void {
  const { host } = files;
  const shared = new Map<number, number>();
  const standard = (descriptor: number) => {
    let handle = shared.get(descriptor);
    if (handle === undefined) {
      handle = handles.adopt(host.alloc(files.className(CLASS)), descriptor, false);
      shared.set(descriptor, handle);
    }
    return handle;
  };
  for (const [name, descriptor] of Object.entries(StandardDescriptor))
    host.method(CLASS, true, `fileHandleWithStandard${name}`, () => standard(descriptor));
  host.method(CLASS, true, "fileHandleWithNullDevice", () => standard(NULL_DEVICE));
  host.method(CLASS, false, "initWithFileDescriptor:", (self, args) =>
    handles.adopt(self, args(Argument.First), false),
  );
  host.method(CLASS, false, "initWithFileDescriptor:closeOnDealloc:", (self, args) =>
    handles.adopt(self, args(Argument.First), args(Argument.Second) !== 0),
  );
  for (const [selector, flags, missing] of [
    ["fileHandleForReadingFromURL:error:", Open.ReadOnly, CocoaError.ReadNoSuchFile],
    ["fileHandleForWritingToURL:error:", Open.WriteOnly, CocoaError.NoSuchFile],
    ["fileHandleForUpdatingURL:error:", Open.ReadWrite, CocoaError.NoSuchFile],
  ] as const)
    host.method(CLASS, true, selector, async (_, args) => {
      const fail = (code: number, domain: string) => {
        if (args(Argument.Second)) host.write(args(Argument.Second), files.makeError(code, domain));
        return 0;
      };
      const url = args(Argument.First);
      const isFile = url && (await files.sendNumber(url, "isFileURL"));
      if (!isFile) return fail(CocoaError.ReadUnsupportedScheme, ErrorDomain.Cocoa);
      const path = pointerResult(await host.send(url, "fileSystemRepresentation"));
      const opened = await handles.openPath(path, flags);
      if (opened > 0) return opened;
      return -opened === POSIX_NO_ENTRY
        ? fail(missing, ErrorDomain.Cocoa)
        : fail(-opened, ErrorDomain.POSIX);
    });
}
