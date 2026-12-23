import type { FileSystemServices } from "../foundation/files/types";
import type { ResolvedOptions } from "./runtime-types";

/** The libc services files reach lazily, as the original host object did. */
export function systemServices(options: ResolvedOptions): FileSystemServices {
  const sys = (): FileSystemServices => {
    if (!options.sys) throw new TypeError("Cannot read properties of undefined (reading 'funcs')");
    return options.sys;
  };
  return {
    get funcs() {
      return sys().funcs;
    },
    setMetadata: (path, update) => sys().setMetadata(path, update),
    protection: (path) => sys().protection(path),
    readFile: (path) => sys().readFile(path),
    replaceFile: (path, bytes) => sys().replaceFile(path, bytes),
    checkWritable: (path) => sys().checkWritable(path),
    device: (descriptor) => sys().device?.(descriptor),
  };
}
