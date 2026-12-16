import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";
import type { HostFiles } from "./host-files";

const MANAGER = "NSFileManager";
const TRAILING_SLASHES = /\/+$/u;
const POSIX = { Missing: 2, Exists: 17, Invalid: 22, Unsupported: 45 } as const;
/** NSFileWriteFileExistsError. */
const FILE_EXISTS = 516;

export function installMoveAndLinks(files: HostFiles): void {
  const { host } = files;
  const { method, text, send } = host;
  const fail = (output: number, code: number, domain: string): number => {
    if (output) host.write(output, files.makeError(code, domain));
    return 0;
  };
  const move = async (source: number, target: number, output: number): Promise<number> => {
    if (!source || !target) return fail(output, POSIX.Invalid, ErrorDomain.POSIX);
    const to = text(target).replace(TRAILING_SLASHES, "");
    if (await files.pathCall(to, (path) => files.stat(path, 0)))
      return fail(output, FILE_EXISTS, ErrorDomain.Cocoa);
    const from = text(source).replace(TRAILING_SLASHES, "");
    const moved = await files.pathCall(from, (old) =>
      files.pathCall(to, (next) => files.invoke("_rename", old, next)),
    );
    return moved === 0 ? 1 : files.failure(output);
  };
  method(MANAGER, false, "moveItemAtPath:toPath:error:", (_, args) =>
    move(args(Argument.First), args(Argument.Second), args(Argument.Third)),
  );
  method(MANAGER, false, "moveItemAtURL:toURL:error:", async (_, args) =>
    move(
      await files.sendNumber(args(Argument.First), "path"),
      await files.sendNumber(args(Argument.Second), "path"),
      args(Argument.Third),
    ),
  );
  method(MANAGER, false, "displayNameAtPath:", (_, args) =>
    send(args(Argument.First), "lastPathComponent"),
  );
  // The guest filesystem has no symbolic links, so no path is ever one.
  method(MANAGER, false, "createSymbolicLinkAtPath:withDestinationPath:error:", (_, args) =>
    fail(args(Argument.Third), POSIX.Unsupported, ErrorDomain.POSIX),
  );
  method(MANAGER, false, "destinationOfSymbolicLinkAtPath:error:", async (_, args) => {
    const exists = await files.stat(host.utf8(args(Argument.First)), 0);
    return fail(args(Argument.Second), exists ? POSIX.Invalid : POSIX.Missing, ErrorDomain.POSIX);
  });
}
