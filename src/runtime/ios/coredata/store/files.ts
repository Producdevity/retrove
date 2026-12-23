import { guestFiles, UnreadableFile, type GuestFiles } from "../../../sqlite/guest-files";
import { ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import type { ObjcHeap } from "../../objc/runtime-types";
import type { FileSystemServices } from "../../foundation/files/types";

const UNLINK = "_unlink";

export interface StoreFiles extends Pick<GuestFiles, "readFile"> {
  /** Deletes a file if it is there. */
  readonly remove: (path: string) => Promise<void>;
}
/** What stores need of files besides SQLite. */
export function storeFiles(heap: ObjcHeap, sys: FileSystemServices): StoreFiles {
  const { readFile } = guestFiles(sys);
  const read = async (path: string): Promise<Uint8Array | undefined> => {
    try {
      return await readFile(path);
    } catch (failure) {
      if (!(failure instanceof UnreadableFile)) throw failure;
      throw new CoreDataError(ErrorCode.FileRead, failure.message);
    }
  };
  return {
    readFile: read,
    remove: async (path) => {
      const pointer = heap.string(path);
      try {
        const failed = await sys.funcs[UNLINK]?.((index) => (index ? 0 : pointer));
        if (failed && (await read(path)))
          throw new CoreDataError(ErrorCode.FileWrite, `Failed to delete ${path}`);
      } finally {
        heap.free(pointer);
      }
    },
  };
}
