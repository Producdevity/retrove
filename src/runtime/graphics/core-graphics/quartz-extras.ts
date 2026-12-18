import type { GuestMemory } from "../../memory/guest-memory";
import type { Imports } from "./context-calls";
import { contextLayerImports } from "./context-layers";
import { contextQueryImports } from "./context-queries";
import { contextSettingImports } from "./context-settings";
import { contextSpaceImports } from "./context-space";
import type { FileProviders } from "./file-providers";
import { imageExtraImports } from "./image-extras";
import { pathExtraImports } from "./path-extra";
import type { Segment } from "./paths";
import type { QuartzObjects } from "./quartz-objects";
import type { QuartzTable } from "./quartz-table";
import { typeIdImports } from "./type-ids";

interface Memory {
  allocate: (size: number) => number;
  free: (pointer: number) => void;
}

/** The later additions: path extras, context queries and settings, layers, TypeIDs and image extras. */
export function extraImports(
  objects: QuartzObjects,
  cpu: GuestMemory,
  memory: Memory,
  paths: QuartzTable<Segment[]>,
  files: FileProviders,
): Imports {
  return {
    ...pathExtraImports(
      {
        floats: (pointer, count) => objects.floats(pointer, count),
        allocate: memory.allocate,
        free: memory.free,
        write: (address, bytes) => cpu.write(address, bytes),
        callGuest: objects.callGuest,
      },
      paths,
    ),
    ...contextSpaceImports(objects),
    ...contextQueryImports(objects, paths),
    ...contextLayerImports(objects),
    ...contextSettingImports(objects),
    ...typeIdImports(),
    ...imageExtraImports(objects, {
      bytes: (pointer) => files.bytes(pointer),
      allocate: memory.allocate,
      free: memory.free,
    }),
  };
}
