import type { QuartzType } from "../../../ios/abi/type-ids";
import { decodeImageFile } from "../encoded-images";
import type { FileProviders } from "../file-providers";
import type { Imports } from "../context-calls";
import type { HandleTable } from "../quartz-types";
import type { QuartzObjects } from "../quartz-objects";
import { imageIo } from "./index";
import type { ImageIoHost } from "./host";
import { imageIoPlatform } from "./platform";

interface Hosted {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
}
/** ImageIO wired to the Quartz objects, or nothing when the runtime provides no host. */
export function hostedImageIo(
  objects: QuartzObjects,
  host: ImageIoHost | undefined,
  files: {
    readFile: (path: string) => Promise<Uint8Array | undefined>;
    urlPath: (url: number) => Promise<string | null>;
  },
  providers: FileProviders,
): Hosted {
  if (!host) return { imports: {}, tables: [], types: [] };
  const io = imageIo(
    imageIoPlatform(objects, host, {
      ...files,
      providerBytes: (pointer) => providers.bytes(pointer),
      decode: decodeImageFile,
    }),
  );
  return {
    imports: io.imports,
    tables: [io.sources, io.destinations],
    types: [
      [io.sources, "CGImageSource"],
      [io.destinations, "CGImageDestination"],
    ],
  };
}
