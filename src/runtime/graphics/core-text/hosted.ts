import type { QuartzType } from "../../ios/abi/type-ids";
import { createRaster, type RasterContext } from "../core-graphics/bitmap-context";
import type { Imports } from "../core-graphics/context-calls";
import { pathEdges } from "../core-graphics/path-geometry";
import type { Segment } from "../core-graphics/paths";
import type { QuartzTable } from "../core-graphics/quartz-table";
import type { QuartzObjects } from "../core-graphics/quartz-objects";
import type { HandleTable } from "../core-graphics/quartz-types";
import type { TextState } from "../core-graphics/text";
import { cssFont } from "./fonts";
import type { CoreTextHost } from "./host";
import { coreText } from "./index";

interface Hosted {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
}
/** CoreText wired to the Quartz objects, or nothing when the runtime provides no host. */
export function hostedCoreText(
  objects: QuartzObjects,
  host: CoreTextHost | undefined,
  textState: (context: number) => TextState,
  paths: QuartzTable<Segment[]>,
): Hosted {
  if (!host) return { imports: {}, tables: [], types: [] };
  let canvas: RasterContext | undefined;
  const text = coreText({
    host,
    textState,
    pathBox: (pointer) => {
      const path = paths.get(pointer);
      return path && pathEdges(path, false);
    },
    memory: {
      allocate: (size) => objects.heap.zero(size),
      free: (pointer) => objects.heap.free(pointer),
      write: (pointer, bytes) => objects.cpu.write(pointer, bytes),
    },
    measure: (font, value) => {
      canvas ??= createRaster(1, 1);
      canvas.font = cssFont(font);
      return canvas.measureText(value).width;
    },
    color: (pointer) => (objects.colors.has(pointer) ? objects.colors.rgba(pointer) : undefined),
    paint: (context, draw) => objects.paint(context, draw),
  });
  return text;
}
