import type { QuartzType } from "../../ios/abi/type-ids";
import { hostedCoreText, type GraphicsText } from "../core-text/hosted";
import type { CoreTextAccess } from "../core-text/index";
import type { Imports } from "./context-calls";
import type { FileProviders } from "./file-providers";
import { hostedImageIo } from "./image-io/hosted";
import type { Segment } from "./paths";
import type { QuartzObjects } from "./quartz-objects";
import type { QuartzTable } from "./quartz-table";
import type { HandleTable } from "./quartz-types";

export interface Hosted {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
  readonly coreText?: CoreTextAccess | undefined;
}
/** The frameworks that read and write Foundation objects, present when the runtime hosts them. */
export function hostedServices(
  objects: QuartzObjects,
  files: {
    readFile: (path: string) => Promise<Uint8Array | undefined>;
    urlPath: (url: number) => Promise<string | null>;
  },
  providers: FileProviders,
  text: GraphicsText,
  paths: QuartzTable<Segment[]>,
): Hosted {
  const coreText = hostedCoreText(objects, objects.objc.coreText, files, text, paths);
  const parts = [hostedImageIo(objects, objects.objc.imageIo, files, providers), coreText];
  return {
    imports: parts.reduce<Imports>((all, part) => ({ ...all, ...part.imports }), {}),
    tables: parts.flatMap((part) => part.tables),
    types: parts.flatMap((part) => part.types),
    coreText: coreText.access,
  };
}
