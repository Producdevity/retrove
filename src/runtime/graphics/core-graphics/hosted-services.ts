import type { QuartzType } from "../../ios/abi/type-ids";
import { hostedCoreText } from "../core-text/hosted";
import type { Imports } from "./context-calls";
import type { FileProviders } from "./file-providers";
import { hostedImageIo } from "./image-io/hosted";
import type { Segment } from "./paths";
import type { QuartzObjects } from "./quartz-objects";
import type { QuartzTable } from "./quartz-table";
import type { HandleTable } from "./quartz-types";
import type { TextState } from "./text";

export interface Hosted {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: readonly (readonly [HandleTable, QuartzType])[];
}
/** The frameworks that read and write Foundation objects, present when the runtime hosts them. */
export function hostedServices(
  objects: QuartzObjects,
  files: {
    readFile: (path: string) => Promise<Uint8Array | undefined>;
    urlPath: (url: number) => Promise<string | null>;
  },
  providers: FileProviders,
  text: { state: (context: number) => TextState },
  paths: QuartzTable<Segment[]>,
): Hosted {
  const parts = [
    hostedImageIo(objects, objects.objc.imageIo, files, providers),
    hostedCoreText(objects, objects.objc.coreText, text.state, paths),
  ];
  return {
    imports: parts.reduce<Imports>((all, part) => ({ ...all, ...part.imports }), {}),
    tables: parts.flatMap((part) => part.tables),
    types: parts.flatMap((part) => part.types),
  };
}
