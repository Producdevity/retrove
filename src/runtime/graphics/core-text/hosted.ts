import type { QuartzType } from "../../ios/abi/type-ids";
import type { Imports } from "../core-graphics/context-calls";
import { pathEdges } from "../core-graphics/path-geometry";
import type { Segment } from "../core-graphics/paths";
import type { QuartzTable } from "../core-graphics/quartz-table";
import type { QuartzObjects } from "../core-graphics/quartz-objects";
import type { HandleTable } from "../core-graphics/quartz-types";
import type { CGFont, TextState } from "../core-graphics/text";
import type { InstalledFonts } from "../fonts/installed";
import type { TextMeasurer } from "../fonts/measure";
import type { CoreTextHost, CoreTextPlatform } from "./host";
import { coreText, type CoreTextAccess } from "./index";

interface Hosted {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
  readonly access?: CoreTextAccess;
}
/** The CoreGraphics text that CoreText shares. */
export interface GraphicsText {
  readonly state: (context: number) => TextState;
  readonly fonts: QuartzTable<CGFont>;
  readonly installed: InstalledFonts;
  readonly measure: TextMeasurer;
}
/** CoreText wired to the Quartz objects, or nothing when the runtime provides no host. */
export function hostedCoreText(
  objects: QuartzObjects,
  host: CoreTextHost | undefined,
  files: Pick<CoreTextPlatform, "readFile" | "urlPath">,
  text: GraphicsText,
  paths: QuartzTable<Segment[]>,
): Hosted {
  if (!host) return { imports: {}, tables: [], types: [] };
  return coreText({
    ...{ host, measurer: text.measure, installed: text.installed, graphicsFonts: text.fonts },
    ...{ readFile: files.readFile, urlPath: files.urlPath, textState: text.state },
    pathBox: (pointer) => {
      const path = paths.get(pointer);
      return path && pathEdges(path, false);
    },
    memory: {
      allocate: (size) => objects.heap.zero(size),
      free: (pointer) => objects.heap.free(pointer),
      read: (pointer, length) => objects.cpu.read(pointer, length),
      write: (pointer, bytes) => objects.cpu.write(pointer, bytes),
    },
    color: (pointer) => (objects.colors.has(pointer) ? objects.colors.rgba(pointer) : undefined),
    paint: (context, draw) => objects.paint(context, draw),
  });
}
