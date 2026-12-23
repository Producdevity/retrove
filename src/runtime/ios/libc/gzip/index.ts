import type { ErrnoAddress } from "../bsd-errno";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { FileImports } from "../files";
import type { GuestHeap, GuestImport } from "../guest-imports";
import type { GzContext } from "./context";
import { fileDescriptors } from "./descriptors";
import { fileImports } from "./file-imports";
import { ioImports } from "./io-imports";
import { positionImports } from "./position-imports";
import { GzTable } from "./table";

/** zlib's gz* file API, over the guest descriptor table and the host inflate and deflate. */
export function gzipImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "alloc" | "free" | "zero" | "string">,
  errno: ErrnoAddress,
  files: FileImports,
): Record<string, GuestImport> {
  const context: GzContext = {
    cpu,
    heap,
    table: new GzTable(cpu, heap),
    descriptors: fileDescriptors(cpu, heap, errno, files),
  };
  return { ...fileImports(context), ...ioImports(context), ...positionImports(context) };
}
