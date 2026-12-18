import type { Imports } from "../context-calls";
import type { QuartzTable } from "../quartz-table";
import type { DestinationState } from "./destination";
import { destinationImports } from "./destination-imports";
import type { ImageIoPlatform } from "./host";
import type { ImageSourceState } from "./source";
import { sourceImports } from "./source-imports";

export interface ImageIo {
  readonly imports: Imports;
  readonly sources: QuartzTable<ImageSourceState>;
  readonly destinations: QuartzTable<DestinationState>;
}
/** CGImageSource and CGImageDestination. */
export function imageIo(platform: ImageIoPlatform): ImageIo {
  const source = sourceImports(platform);
  const destination = destinationImports(platform, source.sources);
  return {
    imports: { ...source.imports, ...destination.imports },
    sources: source.sources,
    destinations: destination.destinations,
  };
}
