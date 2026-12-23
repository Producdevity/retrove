import { guestFiles, type GuestFiles } from "../../../sqlite/guest-files";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { ObjcHeap } from "../../objc/runtime-types";
import type { FileSystemServices } from "../../foundation/files/types";

const UNLINK = "_unlink";

export interface StoreFiles extends GuestFiles {
  /** Deletes a file if it is there. */
  readonly remove: (path: string) => Promise<void>;
}
/** Whole store files, read and written through the app's own libc. */
export function storeFiles(cpu: GuestMemory, heap: ObjcHeap, sys: FileSystemServices): StoreFiles {
  return {
    readFile: (path) => guestFiles(cpu, heap, sys).readFile(path),
    writeFile: (path, bytes) => guestFiles(cpu, heap, sys).writeFile(path, bytes),
    remove: async (path) => {
      const pointer = heap.string(path);
      try {
        await sys.funcs[UNLINK]?.((index) => (index ? 0 : pointer));
      } finally {
        heap.free(pointer);
      }
    },
  };
}
