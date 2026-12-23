import { guestFiles } from "../../sqlite/guest-files";
import type { ObjcCore } from "./core";
import { systemServices } from "./system-services";

/** The app's own media files, by their paths on the device. */
export function mediaFiles({ guest, options }: ObjcCore) {
  const sys = systemServices(options),
    { readFile, writeFile } = guestFiles(sys);
  const call = async (name: string, path: string): Promise<number> => {
    const run = sys.funcs[name];
    if (!run) throw new Error(`Missing libc function ${name}`);
    const pointer = guest.heap.string(path);
    try {
      return Number(await run((index) => (index ? 0 : pointer)));
    } finally {
      guest.heap.free(pointer);
    }
  };
  return {
    readFile,
    writeFile,
    exists: async (path: string) => !(await call("_access", path)),
    remove: async (path: string) => void (await call("_unlink", path)),
  };
}
